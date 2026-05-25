export type UserRole = 'Admin' | 'ProjectOwner' | 'TaskOwner'

export interface User {
  id: string
  name: string
  role: UserRole
}

export type TaskStatus = 'todo' | 'doing' | 'done' | 'blocked'
export type TaskPriority = 'P0' | 'P1' | 'P2'
export type MeetingRoomAvailabilitySlotStatus = 'available' | 'occupied' | 'unknown'

export interface Member {
  id: string
  name: string
  avatar: string
  role: UserRole
  department: string
}

export interface Project {
  id: string
  name: string
  code: string
  ownerId: string
  status: 'active' | 'paused' | 'archived'
  startDate: string
  endDate: string
  description: string
}

export interface Delivery {
  id: string
  taskId: string
  submitterId: string
  url: string
  note: string
  submittedAt: string
  accepted: boolean
}

export interface Task {
  id: string
  projectId: string
  okrId?: string
  title: string
  assigneeId: string
  contactId?: string
  status: TaskStatus
  progress: number
  priority: TaskPriority
  dueDate: string
  prdLink?: string
  kbLink?: string
  deliveries: Delivery[]
}

export interface KeyResult {
  id: string
  text: string
  progress: number
}

export interface OKR {
  id: string
  projectId: string
  objective: string
  keyResults: KeyResult[]
  quarter: string
}

export interface MeetingRoomAvailabilitySlot {
  start: string
  end: string
  status: MeetingRoomAvailabilitySlotStatus
  title?: string
  canSeeDetail: boolean
  eventId?: string
}

export interface MeetingRoomAvailabilityRoom {
  roomId: string
  roomName: string
  capacity?: number
  reserveUntilTime?: string
  slots: MeetingRoomAvailabilitySlot[]
}

export interface MeetingRoomAvailabilityBoard {
  date: string
  rangeStart: string
  rangeEnd: string
  slotMinutes: number
  cached: boolean
  cacheExpiresAt: string
  rooms: MeetingRoomAvailabilityRoom[]
}

export interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
}
