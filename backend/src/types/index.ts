export interface User {
  id: string
  name: string
  role: UserRole
}

export type UserRole = 'Admin' | 'ProjectOwner' | 'TaskOwner'

export type TaskStatus = 'todo' | 'doing' | 'done'
export type TaskPriority = 'high' | 'medium' | 'low'

export interface Task {
  id: string
  projectId: string
  title: string
  status: TaskStatus
  progress: number
  assigneeId: string
  dueDate: string
  priority: TaskPriority
}

export interface Project {
  id: string
  name: string
}

export interface DeliveryPayload {
  content: string
  submittedAt?: string
}

export interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
}
