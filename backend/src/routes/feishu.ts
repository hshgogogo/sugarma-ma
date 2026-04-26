import { Router } from 'express'

const router = Router()

router.post('/events', (req, res) => {
  if (req.body.challenge) {
    return res.json({ challenge: req.body.challenge })
  }
  res.json({ success: true })
})

export default router
