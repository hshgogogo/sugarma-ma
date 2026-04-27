import { Router } from 'express'
import { tasks, findTask, addTask, updateTask, deleteTask, addDelivery, nextId, mockUser } from '../data/mock.js'
import type { Task, Delivery } from '../types/index.js'

const router = Router()

router.get('/', (_req, res) => {
  res.json({ success: true, data: tasks })
})

router.get('/:id', (req, res) => {
  const task = findTask(req.params.id)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true, data: task })
})

router.post('/', (req, res) => {
  const body = req.body as Partial<Task>
  if (!body.title || !body.projectId || !body.assigneeId) {
    return res.status(400).json({ success: false, error: 'title, projectId, assigneeId are required' })
  }
  const task: Task = {
    id: nextId('t'),
    projectId: body.projectId,
    okrId: body.okrId,
    title: body.title,
    assigneeId: body.assigneeId,
    contactId: body.contactId,
    status: body.status ?? 'todo',
    progress: body.progress ?? 0,
    priority: body.priority ?? 'P1',
    dueDate: body.dueDate ?? new Date().toISOString().slice(0, 10),
    prdLink: body.prdLink,
    kbLink: body.kbLink,
    deliveries: [],
  }
  addTask(task)
  res.status(201).json({ success: true, data: task })
})

router.patch('/:id', (req, res) => {
  const updated = updateTask(req.params.id, req.body as Partial<Task>)
  if (!updated) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true, data: updated })
})

router.delete('/:id', (req, res) => {
  const deleted = deleteTask(req.params.id)
  if (!deleted) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true })
})

router.post('/:id/deliveries', (req, res) => {
  const taskId = req.params.id
  const body = req.body as { url?: string; note?: string }
  if (!body.url) {
    return res.status(400).json({ success: false, error: 'url is required' })
  }
  const delivery: Delivery = {
    id: nextId('dl'),
    taskId,
    submitterId: mockUser.id,
    url: body.url,
    note: body.note ?? '',
    submittedAt: new Date().toISOString().slice(0, 10),
    accepted: false,
  }
  const task = addDelivery(taskId, delivery)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  res.status(201).json({ success: true, data: task })
})

export default router
