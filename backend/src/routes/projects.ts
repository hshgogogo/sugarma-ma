import { Router } from 'express'
import { projects, tasks, okrs, memberMap, findProject, updateProject, isOverdue } from '../data/mock.js'

const router = Router()

router.get('/', (_req, res) => {
  const enriched = projects.map((p) => {
    const pTasks = tasks.filter((t) => t.projectId === p.id)
    const avg = pTasks.length
      ? Math.round(pTasks.reduce((s, t) => s + t.progress, 0) / pTasks.length)
      : 0
    const overdue = pTasks.filter((t) => isOverdue(t.dueDate, t.status)).length
    const owner = memberMap[p.ownerId]
    return { ...p, owner, tasks: pTasks, taskCount: pTasks.length, avgProgress: avg, overdueCount: overdue }
  })
  res.json({ success: true, data: enriched })
})

router.get('/:id', (req, res) => {
  const project = findProject(req.params.id)
  if (!project) return res.status(404).json({ success: false, error: 'Project not found' })

  const pTasks = tasks.filter((t) => t.projectId === project.id)
  const projectOkrs = okrs.filter((o) => o.projectId === project.id)
  const owner = memberMap[project.ownerId]
  const avg = pTasks.length
    ? Math.round(pTasks.reduce((s, t) => s + t.progress, 0) / pTasks.length)
    : 0

  res.json({
    success: true,
    data: {
      ...project,
      owner,
      avgProgress: avg,
      tasks: pTasks,
      okrs: projectOkrs,
    },
  })
})

router.patch('/:id', (req, res) => {
  const updated = updateProject(req.params.id, req.body)
  if (!updated) return res.status(404).json({ success: false, error: 'Project not found' })
  res.json({ success: true, data: updated })
})

export default router
