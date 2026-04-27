import { Router } from 'express'
import { tasks, members, projects } from '../data/mock.js'

const router = Router()

router.get('/tasks', (_req, res) => {
  res.json({ success: true, data: tasks })
})

router.get('/members', (_req, res) => {
  res.json({ success: true, data: members })
})

router.get('/projects', (_req, res) => {
  res.json({ success: true, data: projects })
})

export default router
