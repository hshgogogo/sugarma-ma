import crypto from 'crypto'

const APP_ID = process.env.FEISHU_APP_ID ?? ''
const APP_SECRET = process.env.FEISHU_APP_SECRET ?? ''
const BASE_URL = 'https://open.feishu.cn'

let tenantAccessToken = ''
let tokenExpiresAt = 0

let jsapiTicket = ''
let ticketExpiresAt = 0

async function getTenantAccessToken(): Promise<string> {
  if (tenantAccessToken && Date.now() < tokenExpiresAt) {
    return tenantAccessToken
  }

  const resp = await fetch(`${BASE_URL}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: APP_ID, app_secret: APP_SECRET }),
  })

  const data = (await resp.json()) as {
    code: number
    msg: string
    tenant_access_token?: string
    expire?: number
  }

  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`Failed to get tenant_access_token: ${data.msg}`)
  }

  tenantAccessToken = data.tenant_access_token
  tokenExpiresAt = Date.now() + (data.expire ?? 7200) * 1000 - 60_000
  return tenantAccessToken
}

async function getJsapiTicket(): Promise<string> {
  if (jsapiTicket && Date.now() < ticketExpiresAt) {
    return jsapiTicket
  }

  const token = await getTenantAccessToken()

  const resp = await fetch('https://open.feishu.cn/open-apis/jssdk/ticket/get', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  })

  const data = (await resp.json()) as {
    code: number
    msg: string
    data?: { ticket: string; expire_in: number }
  }

  if (data.code !== 0 || !data.data?.ticket) {
    throw new Error(`Failed to get jsapi_ticket: ${data.msg}`)
  }

  jsapiTicket = data.data.ticket
  ticketExpiresAt = Date.now() + (data.data.expire_in ?? 7200) * 1000 - 60_000
  return jsapiTicket
}

export interface JsSdkConfigParams {
  appId: string
  timestamp: number
  nonceStr: string
  signature: string
}

export async function generateJsSdkConfig(url: string): Promise<JsSdkConfigParams> {
  const ticket = await getJsapiTicket()
  const timestamp = Date.now()
  const nonceStr = crypto.randomBytes(16).toString('hex')

  const verifyStr = `jsapi_ticket=${ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${url}`
  const signature = crypto.createHash('sha1').update(verifyStr).digest('hex')

  return { appId: APP_ID, timestamp, nonceStr, signature }
}

export interface FeishuUserInfo {
  openId: string
  name: string
  avatarUrl?: string
  email?: string
  userId?: string
}

export async function exchangeCodeForUserInfo(code: string): Promise<FeishuUserInfo> {
  const token = await getTenantAccessToken()

  const tokenResp = await fetch(
    'https://open.feishu.cn/open-apis/authen/v1/oidc/access_token',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ grant_type: 'authorization_code', code }),
    }
  )

  const tokenData = (await tokenResp.json()) as {
    code: number
    msg: string
    data?: { access_token: string; token_type: string }
  }

  if (tokenData.code !== 0 || !tokenData.data?.access_token) {
    throw new Error(`Failed to exchange code for access_token: ${tokenData.msg}`)
  }

  const userAccessToken = tokenData.data.access_token

  const userResp = await fetch('https://open.feishu.cn/open-apis/authen/v1/user_info', {
    headers: { Authorization: `Bearer ${userAccessToken}` },
  })

  const userData = (await userResp.json()) as {
    code: number
    msg: string
    data?: {
      open_id: string
      name: string
      avatar_url?: string
      email?: string
      user_id?: string
    }
  }

  if (userData.code !== 0 || !userData.data) {
    throw new Error(`Failed to get user info: ${userData.msg}`)
  }

  return {
    openId: userData.data.open_id,
    name: userData.data.name,
    avatarUrl: userData.data.avatar_url,
    email: userData.data.email,
    userId: userData.data.user_id,
  }
}
