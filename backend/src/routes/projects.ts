import { Router } from 'express'
import { mockTasks } from '../data/mock.js'

const router = Router()

router.get('/:id', (req, res) => {
  const projectId = req.params.id
  const projectTasks = mockTasks.filter(t => t.projectId === projectId)
  res.json({
    project: { id: projectId, name: '演示项目' },
    tasks: projectTasks,
  })
})

export default router
