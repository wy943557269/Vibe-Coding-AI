import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import type { Browser, Page } from 'puppeteer-core'
import type { Response } from 'express'
import { AiProxyError, buildMessages } from './ai.ts'
import type { AiRequestContext } from '../src/types/index.ts'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const PROFILE_DIR = path.resolve(currentDir, '../data/gemini-web-profile')
const GEMINI_URL = 'https://gemini.google.com/app'

const READY_TIMEOUT_MS = 20_000
const LOGIN_WAIT_MS = 180_000
const RESPONSE_TIMEOUT_MS = 180_000
const POLL_INTERVAL_MS = 400

const EDITOR_SELECTORS = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  'rich-textarea [contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
  'textarea',
]

const SEND_BUTTON_SELECTORS = [
  'button[aria-label*="发送"]',
  'button[aria-label*="Send"]',
  'button.send-button',
  'button[type="submit"]',
]

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
]

const SOURCE_PROFILE_ROOTS = [
  path.join(os.homedir(), 'Library/Application Support/Google/Chrome'),
  path.join(os.homedir(), 'Library/Application Support/Chromium'),
]

let busy = false

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function writeSseEvent(res: Response, payload: Record<string, string>) {
  if (res.writableEnded) return
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

function findChromeExecutable(): string {
  const fromEnv = (process.env.CHROME_PATH ?? process.env.GEMINI_WEB_CHROME_PATH ?? '').trim()
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new AiProxyError(
    500,
    '未找到本机 Chrome / Chromium 浏览器，请安装 Chrome 或通过环境变量 CHROME_PATH 指定浏览器路径。',
  )
}

function shouldSync(source: string, dest: string): boolean {
  try {
    const sourceStat = fs.statSync(source)
    const destStat = fs.statSync(dest)
    // 目录（如 Local Storage）只在目标不存在时复制，避免每次全量拷贝
    if (sourceStat.isDirectory()) return false
    return sourceStat.mtimeMs > destStat.mtimeMs || sourceStat.size !== destStat.size
  } catch {
    return true
  }
}

/**
 * 将本机 Chrome 已登录的配置（Cookie、Local Storage 等）同步到独立的运行目录，
 * 这样既能复用已登录的 Gemini 会话，又不会干扰用户正在使用的 Chrome。
 * 若系统权限不允许读取本机 Chrome 数据，则退回独立配置目录（首次在其中登录一次即可）。
 */
function syncLoginProfile(): void {
  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  const relativeFiles = [
    'Local State',
    path.join('Default', 'Cookies'),
    path.join('Default', 'Cookies-journal'),
    path.join('Default', 'Network', 'Cookies'),
    path.join('Default', 'Network', 'Cookies-journal'),
    path.join('Default', 'Local Storage'),
  ]
  for (const root of SOURCE_PROFILE_ROOTS) {
    let copied = 0
    let failed = 0
    for (const relative of relativeFiles) {
      const source = path.join(root, relative)
      const dest = path.join(PROFILE_DIR, relative)
      try {
        if (!fs.existsSync(source)) continue
        if (!shouldSync(source, dest)) continue
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const stat = fs.statSync(source)
        if (stat.isDirectory()) {
          fs.cpSync(source, dest, { recursive: true, force: true })
        } else {
          fs.copyFileSync(source, dest)
        }
        copied += 1
      } catch {
        failed += 1
      }
    }
    if (copied > 0) {
      console.log(`[gemini-web] 已从本机 Chrome 同步登录状态（${copied} 项）：${root}`)
      return
    }
    if (failed > 0) {
      console.warn(
        `[gemini-web] 无法读取本机 Chrome 登录状态（${root}），将使用独立配置目录；首次使用需在弹出的 Gemini 窗口中登录一次。`,
      )
    }
  }
}

function buildGeminiPrompt(ctx: AiRequestContext): string {
  const messages = buildMessages(ctx)
  const system = messages.find((item) => item.role === 'system')?.content ?? ''
  const user = messages.find((item) => item.role === 'user')?.content ?? ''
  return `${system}\n\n${user}\n\n请直接输出最终结果，不要输出任何解释、前言或 Markdown 代码块标记。`
}

async function findEditor(page: Page): Promise<boolean> {
  return page.evaluate((selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector)
      if (el) return true
    }
    return false
  }, EDITOR_SELECTORS)
}

async function detectLoginWall(page: Page): Promise<boolean> {
  const url = page.url()
  if (url.includes('accounts.google.com')) return true
  return page.evaluate(() => {
    const loginLink = document.querySelector('a[href*="accounts.google.com"]')
    return Boolean(loginLink)
  })
}

/**
 * 等待 Gemini 编辑框就绪；若检测到未登录，则保持浏览器窗口打开，
 * 等待用户在窗口中完成 Google 登录（最多 3 分钟）。
 */
async function waitForGeminiReady(
  page: Page,
  emitStatus: (text: string) => void,
  isAborted: () => boolean,
): Promise<void> {
  const startedAt = Date.now()
  let loginNotified = false
  let loadedAt = 0
  while (Date.now() - startedAt < LOGIN_WAIT_MS) {
    if (isAborted()) throw new Error('生成已取消')
    if (await findEditor(page)) return
    const elapsed = Date.now() - startedAt
    // 页面加载初期先不判断登录墙，避免误报
    if (elapsed > 2500) {
      const loginWall = await detectLoginWall(page)
      if (loginWall) {
        if (!loginNotified) {
          loginNotified = true
          emitStatus('未检测到已登录的 Gemini，请在弹出的浏览器窗口中登录 Google 账号（最长等待 3 分钟）…')
        }
      } else {
        if (!loadedAt) loadedAt = Date.now()
        if (Date.now() - loadedAt > READY_TIMEOUT_MS) {
          throw new Error('Gemini 页面未就绪，请检查网络后重试。')
        }
      }
    }
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error('Gemini 页面未就绪或尚未登录，请先在浏览器中登录 Gemini 后重试。')
}

async function insertPrompt(page: Page, prompt: string): Promise<void> {
  const clicked = await page.evaluate((selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector) as HTMLElement | null
      if (el) {
        el.focus()
        el.click()
        return true
      }
    }
    return false
  }, EDITOR_SELECTORS)
  if (!clicked) throw new Error('未找到 Gemini 输入框')
  await sleep(150)
  const client = await page.createCDPSession()
  await client.send('Input.insertText', { text: prompt })
  await client.detach().catch(() => undefined)
  await sleep(200)
}

async function submitPrompt(page: Page): Promise<void> {
  const clicked = await page.evaluate((selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector) as HTMLButtonElement | null
      if (el && !el.disabled) {
        el.click()
        return true
      }
    }
    return false
  }, SEND_BUTTON_SELECTORS)
  if (!clicked) {
    await page.keyboard.press('Enter')
  }
}

interface ResponseState {
  count: number
  text: string
  generating: boolean
}

async function readResponseState(page: Page): Promise<ResponseState> {
  return page.evaluate(() => {
    const stopSelectors = [
      'button[aria-label*="停止"]',
      'button[aria-label*="Stop"]',
      '.stop-button',
    ]
    const generating = stopSelectors.some((selector) => Boolean(document.querySelector(selector)))

    let nodes = Array.from(document.querySelectorAll('model-response'))
    if (nodes.length === 0) {
      nodes = Array.from(document.querySelectorAll('message-content.model-response-text'))
    }
    const last = nodes[nodes.length - 1] as HTMLElement | undefined
    if (!last) return { count: nodes.length, text: '', generating }

    const contentEl = (last.querySelector('.markdown') ?? last) as HTMLElement
    const text = (contentEl.innerText ?? contentEl.textContent ?? '').trim()
    return { count: nodes.length, text, generating }
  })
}

async function waitForResponse(
  page: Page,
  previousCount: number,
  emitStatus: (text: string) => void,
  emitContent: (delta: string) => void,
  isAborted: () => boolean,
): Promise<string> {
  const startedAt = Date.now()
  let lastText = ''
  let emitted = ''
  let stableSince = Date.now()
  let sawGenerating = false

  while (Date.now() - startedAt < RESPONSE_TIMEOUT_MS) {
    if (isAborted()) throw new Error('生成已取消')
    const state = await readResponseState(page)
    const hasNewResponse = state.count > previousCount

    if (state.generating && !sawGenerating) {
      sawGenerating = true
      emitStatus('Gemini 正在生成…')
    }

    if (hasNewResponse && state.text) {
      if (state.text !== lastText) {
        lastText = state.text
        stableSince = Date.now()
      }
      if (state.text.startsWith(emitted)) {
        const delta = state.text.slice(emitted.length)
        if (delta) {
          emitted = state.text
          emitContent(delta)
        }
      }
      const stableFor = Date.now() - stableSince
      if (!state.generating && stableFor > 900) {
        return state.text
      }
      // 部分情况下停止按钮不会消失，文本长时间稳定也视为完成
      if (stableFor > 5000) {
        return state.text
      }
    }
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error('等待 Gemini 生成结果超时，请重试。')
}

async function runGeminiWebGeneration(
  ctx: AiRequestContext,
  emitStatus: (text: string) => void,
  emitContent: (delta: string) => void,
  isAborted: () => boolean,
): Promise<string> {
  const executablePath = findChromeExecutable()
  emitStatus('正在同步本机 Chrome 登录状态…')
  syncLoginProfile()

  emitStatus('正在启动浏览器并打开 Gemini…')
  let browser: Browser | null = null
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: false,
      defaultViewport: null,
      userDataDir: PROFILE_DIR,
      ignoreDefaultArgs: ['--enable-automation'],
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        '--disable-features=Translate',
        '--window-size=1280,900',
        '--lang=zh-CN',
      ],
    })

    const pages = await browser.pages()
    const page = pages[0] ?? (await browser.newPage())
    page.setDefaultTimeout(15_000)

    emitStatus('正在打开 Gemini 网页版…')
    await page.goto(GEMINI_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await waitForGeminiReady(page, emitStatus, isAborted)

    const before = await readResponseState(page)
    const prompt = buildGeminiPrompt(ctx)
    emitStatus('正在向 Gemini 发送生成请求…')
    await insertPrompt(page, prompt)
    await submitPrompt(page)

    emitStatus('Gemini 正在思考…')
    const finalText = await waitForResponse(page, before.count, emitStatus, emitContent, isAborted)
    if (!finalText.trim()) {
      throw new Error('Gemini 没有返回内容，请重试。')
    }
    return finalText
  } finally {
    if (browser) {
      const keepOpen = process.env.GEMINI_WEB_KEEP_OPEN === '1'
      if (!keepOpen) {
        await browser.close().catch(() => undefined)
      }
    }
  }
}

/**
 * Gemini 网页版生成：自动打开本机已登录的 Gemini，发送包含书籍架构/章节上下文的提示词，
 * 将生成结果通过 SSE 流式返回给前端（与 /api/ai/stream 协议一致）。
 */
export async function proxyGeminiWebStream(ctx: AiRequestContext, res: Response): Promise<void> {
  if (busy) {
    throw new AiProxyError(409, 'Gemini 网页版正在生成中，请等待当前请求完成后再试。', 'GEMINI_BUSY')
  }
  busy = true

  let aborted = false
  const onClose = () => {
    if (!res.writableEnded) aborted = true
  }
  res.on('close', onClose)

  res.status(200)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const emitStatus = (text: string) => writeSseEvent(res, { status: text })
  const emitContent = (delta: string) => writeSseEvent(res, { content: delta })

  try {
    await runGeminiWebGeneration(ctx, emitStatus, emitContent, () => aborted)
    if (!res.writableEnded) {
      res.write('data: [DONE]\n\n')
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gemini 网页版生成失败'
    if (!aborted) {
      writeSseEvent(res, { error: message })
    }
  } finally {
    busy = false
    res.off('close', onClose)
    if (!res.writableEnded) res.end()
  }
}
