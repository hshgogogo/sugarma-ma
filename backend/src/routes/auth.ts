import { Router } from 'express'
import { mockUser, memberMap, members } from '../data/mock.js'
import { exchangeCodeForUserInfo } from '../services/feishu.js'

const router = Router()

router.get('/me', (_req, res) => {
  res.json({ success: true, data: { ...mockUser, members } })
})

interface FeishuLoginBody {
  code?: string
}

router.post('/feishu-login', async (req, res) => {
  const { code } = req.body as FeishuLoginBody

  if (!code) {
    return res.status(400).json({ success: false, error: 'code is required' })
  }

  try {
    const userInfo = await exchangeCodeForUserInfo(code)
    return res.json({ success: true, data: userInfo })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Feishu login failed'
    return res.status(500).json({ success: false, error: message })
  }
})

export default router
