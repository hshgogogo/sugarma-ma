import type { Task, User } from '../types/index.js'

export const mockUser: User = {
  id: 'user-1',
  name: '测试用户',
  role: 'Admin',
}

export const mockTasks: Task[] = [
  {
    id: 'task-1',
    projectId: 'proj-1',
    title: '设计飞书风格的组件库与看板',
    status: 'doing',
    progress: 40,
    assigneeId: 'user-1',
    dueDate: '2024-05-15',
    priority: 'high',
  },
  {
    id: 'task-2',
    projectId: 'proj-1',
    title: '实现前后端联调测试',
    status: 'todo',
    progress: 0,
    assigneeId: 'user-1',
    dueDate: '2024-05-20',
    priority: 'medium',
  },
  {
    id: 'task-3',
    projectId: 'proj-2',
    title: '优化多维表格读写性能',
    status: 'todo',
    progress: 0,
    assigneeId: 'user-2',
    dueDate: '2024-06-01',
    priority: 'low',
  },
]
