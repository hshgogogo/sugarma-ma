import { Router } from 'express'
import { mockUser } from '../data/mock.js'

const router = Router()

router.get('/me', (_req, res) => {
  res.json(mockUser)
})

export default router
