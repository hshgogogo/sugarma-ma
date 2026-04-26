import { Router } from 'express'
import { mockTasks } from '../data/mock.js'

const router = Router()

router.get('/tasks', (_req, res) => {
  res.json({ tasks: mockTasks })
})

export default router
