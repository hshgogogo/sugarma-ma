const API_BASE = '/api'

interface JsSdkConfigResponse {
  appId: string
  timestamp: number
  nonceStr: string
  signature: string
}

interface FeishuLoginResponse {
  openId: string
  name: string
  avatarUrl?: string
  email?: string
  userId?: string
}

export interface FeishuUser {
  openId: string
  name: string
  avatarUrl?: string
  email?: string
}

export function isFeishuEnv(): boolean {
  return typeof window !== 'undefined' && typeof window.tt !== 'undefined'
}

async function fetchJsSdkConfig(url: string): Promise<JsSdkConfigResponse> {
  const resp = await fetch(`${API_BASE}/feishu/jssdk-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })

  const result = (await resp.json()) as {
    success: boolean
    data?: JsSdkConfigResponse
    error?: string
  }

  if (!result.success || !result.data) {
    throw new Error(result.error ?? 'Failed to fetch JSSDK config')
  }

  return result.data
}

async function loginWithCode(code: string): Promise<FeishuLoginResponse> {
  const resp = await fetch(`${API_BASE}/auth/feishu-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })

  const result = (await resp.json()) as {
    success: boolean
    data?: FeishuLoginResponse
    error?: string
  }

  if (!result.success || !result.data) {
    throw new Error(result.error ?? 'Feishu login failed')
  }

  return result.data
}

const JSAPI_LIST = [
  'tt.requestAccess',
  'tt.requestAuthCode',
  'tt.showToast',
  'tt.showModal',
  'tt.showActionSheet',
  'tt.showLoading',
  'tt.hideLoading',
  'tt.setNavigationBar',
  'tt.setNavigationBarColor',
  'tt.onRightNavigationBarClick',
  'tt.closeWindow',
]

let configPromise: Promise<boolean> | null = null

export function configJsSdk(): Promise<boolean> {
  if (configPromise) return configPromise

  configPromise = (async () => {
    if (!isFeishuEnv()) {
      return false
    }

    try {
      const url = window.location.href.split('#')[0]
      const config = await fetchJsSdkConfig(url)

      return new Promise<boolean>((resolve) => {
        window.h5sdk.config({
          appId: config.appId,
          timestamp: config.timestamp,
          nonceStr: config.nonceStr,
          signature: config.signature,
          jsApiList: JSAPI_LIST,
          onSuccess: () => resolve(true),
          onFail: (err: unknown) => {
            console.error('h5sdk.config failed:', err)
            resolve(false)
          },
        })
      })
    } catch (err) {
      console.error('JSSDK config error:', err)
      return false
    }
  })()

  return configPromise
}

export async function feishuLogin(): Promise<FeishuUser | null> {
  if (!isFeishuEnv()) {
    return null
  }

  const tt = window.tt

  try {
    const code = await new Promise<string>((resolve, reject) => {
      if (tt.requestAccess) {
        tt.requestAccess({
          appID: import.meta.env.VITE_FEISHU_APP_ID ?? '',
          scopeList: [],
          success: (res: { code: string }) => resolve(res.code),
          fail: (err: { errno?: number; errString?: string }) => {
            if (err.errno === 103) {
              reject(new Error('FALLBACK_REQUEST_AUTH_CODE'))
            } else {
              reject(new Error(err.errString ?? 'requestAccess failed'))
            }
          },
        })
      } else {
        reject(new Error('FALLBACK_REQUEST_AUTH_CODE'))
      }
    })

    const userInfo = await loginWithCode(code)
    return {
      openId: userInfo.openId,
      name: userInfo.name,
      avatarUrl: userInfo.avatarUrl,
      email: userInfo.email,
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'FALLBACK_REQUEST_AUTH_CODE') {
      return requestAuthCodeFallback()
    }
    console.error('Feishu login error:', err)
    return null
  }
}

async function requestAuthCodeFallback(): Promise<FeishuUser | null> {
  const tt = window.tt
  const requestAuthCode = tt?.requestAuthCode
  if (!requestAuthCode) {
    return null
  }

  try {
    const code = await new Promise<string>((resolve, reject) => {
      requestAuthCode({
        appId: import.meta.env.VITE_FEISHU_APP_ID ?? '',
        success: (res: { code: string }) => resolve(res.code),
        fail: (err: { errString?: string }) =>
          reject(new Error(err.errString ?? 'requestAuthCode failed')),
      })
    })

    const userInfo = await loginWithCode(code)
    return {
      openId: userInfo.openId,
      name: userInfo.name,
      avatarUrl: userInfo.avatarUrl,
      email: userInfo.email,
    }
  } catch (err) {
    console.error('requestAuthCode fallback error:', err)
    return null
  }
}
