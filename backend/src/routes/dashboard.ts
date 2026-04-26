import { Router } from 'express'
import { mockTasks, mockUser } from '../data/mock.js'

const router = Router()

router.get('/personal', (_req, res) => {
  const personalTasks = mockTasks.filter(t => t.assigneeId === mockUser.id)
  res.json({ tasks: personalTasks })
})

export default router
