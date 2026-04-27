import { Router } from 'express'
import { tasks, mockUser, isOverdue } from '../data/mock.js'

const router = Router()

router.get('/personal', (_req, res) => {
  const userId = mockUser.id
  const personalTasks = tasks.filter((t) => t.assigneeId === userId)
  const total = personalTasks.length
  const done = personalTasks.filter((t) => t.status === 'done').length
  const doing = personalTasks.filter((t) => t.status === 'doing').length
  const overdue = personalTasks.filter((t) => isOverdue(t.dueDate, t.status)).length

  res.json({
    success: true,
    data: {
      stats: { total, done, doing, overdue },
      tasks: personalTasks,
    },
  })
})

export default router
