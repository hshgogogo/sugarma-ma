import { Router, type Request, type Response } from 'express'
import multer from 'multer'
import os from 'os'
import path from 'path'
import {
  addDelivery,
  confirmTask,
  deleteDelivery,
  createTask,
  deleteTask,
  ensureTaskStorageForTask,
  getProject,
  getTask,
  listOperationalTasks,
  listTaskResources,
  listTasks,
  taskCollaboratorIds,
  updateProject,
  updateTask,
  upsertServerFile,
} from '../services/repository.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import type { FileStorageProvider, PermissionSyncStatus, Project, Task, User } from '../types/index.js'
import {
  allowedServerFileHint,
  isAllowedServerFile,
  serverFileOpenUrl,
  serverFileUrl,
  storeTaskServerFile,
} from '../services/server-file-storage.js'
import {
  fileUploadMaxBytes,
  isDriveStorageProvider,
  storeTaskDriveFile,
} from '../services/feishu-drive-storage.js'
import {
  assertMeetingRoomAvailableForTask,
  isMeetingRoomUnavailableError,
} from '../services/calendar.js'

const router = Router()
const upload = multer({
  dest: path.join(os.tmpdir(), 'feishu-pm-file-uploads'),
  limits: { fileSize: fileUploadMaxBytes() },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedServerFile(file.originalname)) {
      cb(new Error(`Unsupported file type. Allowed: ${allowedServerFileHint()}`))
      return
    }
    cb(null, true)
  },
})

router.get('/', requireRole('Admin'), async (req, res) => {
  res.json({ success: true, data: await listOperationalTasks(actorContext(req)) })
})

router.get('/:id', requireAuth, async (req, res) => {
  const task = await getTask(String(req.params.id))
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (!canViewTask(req.user, task, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  res.json({ success: true, data: task })
})

router.get('/:id/resources', requireAuth, async (req, res) => {
  const task = await getTask(String(req.params.id))
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (!canViewTask(req.user, task, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  const resources = await listTaskResources(String(req.params.id), req.user)
  if (!resources) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true, data: resources })
})

router.post('/', requireRole('Admin', 'ProjectOwner'), async (req, res) => {
  const body = req.body as Partial<Task>
  if (!body.title || !body.projectId || !body.assigneeId) {
    return res.status(400).json({ success: false, error: 'title, projectId, assigneeId are required' })
  }
  const meetingError = validateMeetingTask(body)
  if (meetingError) return res.status(400).json({ success: false, error: meetingError })
  const project = await getProject(body.projectId)
  if (!project) return res.status(404).json({ success: false, error: 'Project not found' })
  if (project.status === 'archived') {
    return res.status(400).json({ success: false, error: 'Archived projects cannot receive new tasks' })
  }
  if (!canManageProject(req.user, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  if (req.user?.role === 'Admin') {
    await ensureTaskMembersInProjectTeam(project, body)
  } else if (!isAssignableWithinProject(body, project)) {
    return res.status(400).json({ success: false, error: 'assignee and collaborators must be project team members' })
  }
  let task: Task
  try {
    await assertMeetingRoomAvailableForTask(body as Task)
    task = await createTask(body, actorContext(req))
  } catch (err) {
    if (isMeetingRoomUnavailableError(err)) {
      return res.status(409).json({ success: false, error: err.message })
    }
    throw err
  }
  const meetingSyncError = meetingTaskSyncError(task)
  if (meetingSyncError) {
    await deleteTask(task.id).catch(() => false)
    return res.status(409).json({ success: false, error: meetingSyncError })
  }
  res.status(201).json({ success: true, data: task })
})

router.patch('/:id', requireAuth, async (req, res) => {
  const id = String(req.params.id)
  const task = await getTask(id)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })

  const updates = req.body as Partial<Task>
  const project = await getProject(task.projectId)
  if (updates.assigneeId && updates.assigneeId !== task.assigneeId && task.status === 'done') {
    return res.status(400).json({ success: false, error: 'Completed task assignee cannot be changed' })
  }
  if (isArchivedTaskContext(task, project)) {
    return res.status(400).json({ success: false, error: 'Archived tasks cannot be modified' })
  }
  if (!canUpdateTask(req.user, task, updates, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  if (project && canManageProject(req.user, project)) {
    const nextTask = { ...task, ...updates }
    const meetingError = validateMeetingTask(nextTask)
    if (meetingError) return res.status(400).json({ success: false, error: meetingError })
    if (req.user?.role === 'Admin') {
      await ensureTaskMembersInProjectTeam(project, nextTask)
    } else if (!isAssignableWithinProject(nextTask, project)) {
      return res.status(400).json({ success: false, error: 'assignee and collaborators must be project team members' })
    }
  }
  if (task.status === 'pending_confirmation' && userIsTaskAssignee(req.user, task)) {
    return res.status(400).json({ success: false, error: 'Confirm the task before updating progress or status' })
  }
  if (updates.status === 'done' && task.deliveries.length === 0) {
    return res.status(400).json({ success: false, error: 'Submit a delivery before completing the task' })
  }
  if (updates.status === 'done') {
    const hasActiveChildren = (await listTasks()).some(
      (candidate) => candidate.parentTaskId === task.id && candidate.projectId === task.projectId && candidate.status !== 'archived',
    )
    if (hasActiveChildren) {
      return res.status(400).json({ success: false, error: 'Complete all child tasks instead of completing a parent task directly' })
    }
  }
  if (updates.status === 'pending_confirmation' && userIsTaskAssignee(req.user, task)) {
    return res.status(403).json({ success: false, error: 'Task assignee cannot reset task confirmation state' })
  }

  let updated: Task | null
  try {
    if (!isMeetingTaskCompletionOnlyUpdate(task, updates)) {
      await assertMeetingRoomAvailableForTask({ ...task, ...updates }, task)
    }
    updated = await updateTask(id, updates, actorContext(req))
  } catch (err) {
    if (isMeetingRoomUnavailableError(err)) {
      return res.status(409).json({ success: false, error: err.message })
    }
    throw err
  }
  if (!updated) return res.status(404).json({ success: false, error: 'Task not found' })
  const meetingSyncError = isStatusProgressOnlyUpdate(updates) ? null : meetingTaskSyncError(updated)
  if (meetingSyncError) return res.status(409).json({ success: false, error: meetingSyncError, data: updated })
  res.json({ success: true, data: updated })
})

router.post('/:id/confirm', requireAuth, async (req, res) => {
  const id = String(req.params.id)
  const task = await getTask(id)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  if (!userIsTaskAssignee(req.user, task)) {
    return res.status(403).json({ success: false, error: 'Only the task assignee can confirm this task' })
  }
  const body = req.body as { action?: 'accept' | 'reject'; reason?: string }
  if (body.action !== 'accept' && body.action !== 'reject') {
    return res.status(400).json({ success: false, error: 'action must be accept or reject' })
  }
  const updated = await confirmTask(id, req.user!, { action: body.action, reason: body.reason })
  if (!updated) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true, data: updated })
})

router.delete('/:id', requireRole('Admin', 'ProjectOwner'), async (req, res) => {
  const id = String(req.params.id)
  const task = await getTask(id)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (!project || !canManageProject(req.user, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  const deleted = await deleteTask(id)
  if (!deleted) return res.status(404).json({ success: false, error: 'Task not found' })
  res.json({ success: true })
})

router.post('/:id/resources/upload', requireAuth, upload.single('file'), async (req, res) => {
  const taskId = String(req.params.id)
  const task = await getTask(taskId)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (isArchivedTaskContext(task, project)) {
    return res.status(400).json({ success: false, error: 'Archived tasks cannot receive files' })
  }
  if (!canUploadResource(req.user, task, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  if (!project) return res.status(404).json({ success: false, error: 'Project not found' })
  if (!req.file) return res.status(400).json({ success: false, error: 'resource file is required' })

  const allTasks = await listTasks()
  const storageReadyTask = await ensureTaskStorageForTask(task, project)
  const file = isDriveStorageProvider()
    ? await storeTaskDriveFile({
        task: storageReadyTask,
        project,
        file: req.file,
        kind: 'resource',
        uploadedBy: req.user?.id ?? 'system',
      })
    : await storeTaskServerFile({
        task: storageReadyTask,
        project,
        allTasks,
        file: req.file,
        kind: 'resource',
        uploadedBy: req.user?.id ?? 'system',
      })
  const stored = await upsertServerFile(file)
  res.status(201).json({
    success: true,
    data: {
      id: stored.fileId,
      title: stored.fileName,
      type: 'resource',
      source: 'serverFile',
      url: serverFileOpenUrl(stored.fileId),
      fileId: stored.fileId,
      taskId: stored.taskId,
      fileName: stored.fileName,
      fileSize: stored.fileSize,
      mimeType: stored.mimeType,
      uploadedBy: stored.uploadedBy,
      uploadedAt: stored.createdAt,
      kind: stored.kind,
      storageProvider: stored.storageProvider,
      driveFileToken: stored.driveFileToken,
      driveFileUrl: stored.driveFileUrl,
      previewUrl: stored.previewUrl,
      permissionStatus: stored.permissionStatus,
    },
  })
})

router.post('/:id/deliveries/upload', requireAuth, upload.single('file'), handleDeliveryUpload)
router.post('/:id/deliveries', requireAuth, upload.single('file'), handleDeliveryUpload)

router.delete('/:id/deliveries/:deliveryId', requireAuth, async (req, res) => {
  const taskId = String(req.params.id)
  const deliveryId = String(req.params.deliveryId)
  const task = await getTask(taskId)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (isArchivedTaskContext(task, project)) {
    return res.status(400).json({ success: false, error: 'Archived tasks cannot remove deliveries' })
  }
  if (!canSubmitDelivery(req.user, task, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  if (task.status === 'done' && task.deliveries.length <= 1) {
    return res.status(400).json({
      success: false,
      error: '已完成任务至少需要保留一个交付物；如需替换，请先上传新的交付物后再删除旧文件',
    })
  }

  const updated = await deleteDelivery(taskId, deliveryId)
  if (!updated) return res.status(404).json({ success: false, error: 'Delivery not found' })
  res.json({ success: true, data: updated })
})

async function handleDeliveryUpload(req: Request, res: Response) {
  const taskId = String(req.params.id)
  const task = await getTask(taskId)
  if (!task) return res.status(404).json({ success: false, error: 'Task not found' })
  const project = await getProject(task.projectId)
  if (isArchivedTaskContext(task, project)) {
    return res.status(400).json({ success: false, error: 'Archived tasks cannot receive deliveries' })
  }
  if (!canSubmitDelivery(req.user, task, project)) {
    return res.status(403).json({ success: false, error: 'Permission denied' })
  }
  if (task.status === 'pending_confirmation') {
    return res.status(400).json({ success: false, error: 'Confirm the task before submitting delivery' })
  }

  const body = req.body as { url?: string; note?: string }
  let input:
    | {
        url: string
        note?: string
        fileToken?: string
        fileName?: string
        fileType?: string
        fileSize?: number
        backupPath?: string
        remoteParentType?: 'wiki' | 'explorer' | 'mock'
        remoteParentToken?: string
        remoteParentUrl?: string
        storagePath?: string
        storageProvider?: FileStorageProvider
        driveFileToken?: string
        driveFileUrl?: string
        driveParentFolderToken?: string
        previewDocToken?: string
        previewUrl?: string
        permissionStatus?: PermissionSyncStatus
        permissionError?: string
        lastPermissionSyncedAt?: string
        uploadedAt?: string
        fileId?: string
        projectId?: string
        kind?: 'delivery'
        mimeType?: string
        uploadedBy?: string
        createdAt?: string
      }
    | null = null

  if (req.file) {
    if (!project) return res.status(404).json({ success: false, error: 'Project not found' })
    const storageReadyTask = await ensureTaskStorageForTask(task, project)
    const allTasks = await listTasks()
    const stored = isDriveStorageProvider()
      ? await storeTaskDriveFile({
          task: storageReadyTask,
          project,
          file: req.file,
          kind: 'delivery',
          uploadedBy: req.user?.id ?? 'system',
        })
      : await storeTaskServerFile({
          task: storageReadyTask,
          project,
          allTasks,
          file: req.file,
          kind: 'delivery',
          uploadedBy: req.user?.id ?? 'system',
        })
    await upsertServerFile(stored)
    input = {
      url: serverFileOpenUrl(stored.fileId),
      note: body.note,
      fileId: stored.fileId,
      projectId: stored.projectId,
      kind: 'delivery',
      fileName: stored.fileName,
      mimeType: stored.mimeType,
      fileType: path.extname(stored.fileName).replace(/^\./, '').toLowerCase(),
      fileSize: stored.fileSize,
      backupPath: stored.storagePath,
      remoteParentType: stored.storageProvider === 'feishu_drive' ? 'explorer' : 'mock',
      remoteParentToken: stored.driveParentFolderToken,
      remoteParentUrl: storageReadyTask.deliveryFolderUrl ?? serverFileOpenUrl(stored.fileId),
      storageProvider: stored.storageProvider,
      driveFileToken: stored.driveFileToken,
      driveFileUrl: stored.driveFileUrl,
      driveParentFolderToken: stored.driveParentFolderToken,
      previewDocToken: stored.previewDocToken,
      previewUrl: stored.previewUrl,
      permissionStatus: stored.permissionStatus,
      permissionError: stored.permissionError,
      lastPermissionSyncedAt: stored.lastPermissionSyncedAt,
      storagePath: storageReadyTask.storagePath,
      uploadedAt: stored.createdAt,
      uploadedBy: stored.uploadedBy,
      createdAt: stored.createdAt,
    }
  } else if (body.url) {
    input = { url: body.url, note: body.note }
  }

  if (!input) {
    return res.status(400).json({ success: false, error: 'delivery file is required' })
  }
  const updated = await addDelivery(taskId, input, req.user)
  if (!updated) return res.status(404).json({ success: false, error: 'Task not found' })
  res.status(201).json({ success: true, data: updated })
}

export default router

function canUpdateTask(
  user: User | undefined,
  task: Task,
  updates: Partial<Task>,
  project: Project | undefined,
): boolean {
  if (!user) return true
  if (user.role === 'Admin') return true
  if (project?.ownerId === user.id) return true
  if (user.id !== task.assigneeId) return false

  const allowedTaskOwnerFields = new Set<keyof Task>(['progress', 'status'])
  return (
    Object.keys(updates).every((key) => allowedTaskOwnerFields.has(key as keyof Task)) &&
    (updates.status === undefined || updates.status === 'doing' || updates.status === 'done' || updates.status === 'blocked')
  )
}

function isArchivedTaskContext(task: Task, project: Project | undefined): boolean {
  return task.status === 'archived' || project?.status === 'archived'
}

function validateMeetingTask(task: Partial<Task>): string | null {
  if (task.taskType !== 'meeting') return null
  if (!task.meetingStartAt) return 'meetingStartAt is required for meeting tasks'
  const start = Date.parse(normalizeDateTime(task.meetingStartAt))
  if (!Number.isFinite(start)) return 'meetingStartAt is invalid'
  if (task.meetingEndAt) {
    const end = Date.parse(normalizeDateTime(task.meetingEndAt))
    if (!Number.isFinite(end)) return 'meetingEndAt is invalid'
    if (end <= start) return 'meetingEndAt must be later than meetingStartAt'
  }
  return null
}

function meetingTaskSyncError(task: Task): string | null {
  if (task.taskType !== 'meeting') return null
  if (task.calendarStatus === 'error') return task.calendarError ?? '飞书会议日程同步失败'
  return null
}

function isStatusProgressOnlyUpdate(updates: Partial<Task>): boolean {
  const keys = Object.keys(updates)
  return keys.length > 0 && keys.every((key) => key === 'status' || key === 'progress')
}

function isMeetingTaskCompletionOnlyUpdate(task: Task, updates: Partial<Task>): boolean {
  return task.taskType === 'meeting' && updates.status === 'done' && isStatusProgressOnlyUpdate(updates)
}

function normalizeDateTime(value: string): string {
  return /([zZ]|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}:00+08:00`
}

function canSubmitDelivery(user: User | undefined, task: Task, project: Project | undefined): boolean {
  if (!user) return true
  if (user.role === 'Admin') return true
  if (user.id === task.assigneeId) return true
  return Boolean(project && project.ownerId === user.id)
}

function actorContext(req: Request): (Pick<User, 'id'> & { userAccessToken?: string }) | undefined {
  if (!req.user) return undefined
  return { id: req.user.id, userAccessToken: req.feishuUserAccessToken }
}

function canUploadResource(user: User | undefined, task: Task, project: Project | undefined): boolean {
  if (!user) return true
  if (user.role === 'Admin') return true
  if (project?.ownerId === user.id) return true
  return user.id === task.assigneeId
}

function canViewTask(user: User | undefined, task: Task, project: Project | undefined): boolean {
  if (!user) return true
  if (user.role === 'Admin') return true
  if (project?.ownerId === user.id) return true
  return task.assigneeId === user.id || taskCollaboratorIds(task).includes(user.id)
}

function userIsTaskAssignee(user: User | undefined, task: Pick<Task, 'assigneeId'>): boolean {
  return Boolean(user && user.id === task.assigneeId)
}

function canManageProject(user: User | undefined, project: { ownerId: string }): boolean {
  if (!user) return true
  return user.role === 'Admin' || project.ownerId === user.id
}

function isAssignableWithinProject(task: Partial<Task>, project: { ownerId: string; teamMemberIds?: string[] }): boolean {
  const allowed = new Set([project.ownerId, ...(project.teamMemberIds ?? [])])
  const collaboratorIds = taskCollaboratorIds(task)
  return Boolean(task.assigneeId && allowed.has(task.assigneeId) && collaboratorIds.every((id) => allowed.has(id)))
}

async function ensureTaskMembersInProjectTeam(
  project: Project,
  task: Partial<Task>,
): Promise<void> {
  const requiredMemberIds = [
    task.assigneeId,
    ...taskCollaboratorIds(task),
  ].filter((id): id is string => Boolean(id))
  const currentTeamMemberIds = new Set([project.ownerId, ...(project.teamMemberIds ?? [])])
  const missingMemberIds = requiredMemberIds.filter((id) => !currentTeamMemberIds.has(id))
  if (!missingMemberIds.length) return

  await updateProject(project.id, {
    teamMemberIds: [...currentTeamMemberIds, ...missingMemberIds],
  })
}
