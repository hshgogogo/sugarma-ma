import { Router } from 'express'
import { generateJsSdkConfig } from '../services/feishu.js'

const router = Router()

interface JsSdkConfigBody {
  url?: string
}

router.post('/jssdk-config', async (req, res) => {
  const { url } = req.body as JsSdkConfigBody

  if (!url) {
    return res.status(400).json({ success: false, error: 'url is required' })
  }

  try {
    const config = await generateJsSdkConfig(url)
    return res.json({ success: true, data: config })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate JSSDK config'
    return res.status(500).json({ success: false, error: message })
  }
})

router.post('/events', (req, res) => {
  if (req.body.challenge) {
    return res.json({ challenge: req.body.challenge })
  }
  res.json({ success: true })
})

export default router
