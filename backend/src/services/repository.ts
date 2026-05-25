import crypto from 'crypto'
import { isOverdue } from '../data/mock.js'
import { getResourceProvider, initializeResourceProvider } from '../resources/index.js'
import type {
  AgentEventLog,
  Delivery,
  Member,
  Project,
  ProjectChatCategory,
  ProjectChatChannel,
  ResourceIndexEntry,
  ServerFileMetadata,
  SyncCursor,
  Task,
  TaskNodeType,
  TaskStatus,
  User,
} from '../types/index.js'
import {
  addProjectChatMembers,
  createProjectChat,
  dissolveProjectChat,
  sendBotTextMessage,
  updateProjectChatInfo,
} from './feishu-bot.js'
import {
  notifyDeliveryPending,
  notifyTaskAssigneeTransferRequested,
  notifyProjectChat,
  notifyTaskConfirmationResult,
  notifyTaskCreated,
  notifyTaskUpdated,
  projectChatName,
} from './notifications.js'
import {
  ensureProjectMemberFolders,
  ensureProjectStorage,
  ensureTaskStorage,
} from './storage-manager.js'
import { deleteDriveNode } from './feishu-drive-storage.js'
import { deleteStoredServerFile, serverFileOpenUrl } from './server-file-storage.js'
import {
  FILM_PROJECT_TEMPLATE_ID,
  FILM_PROJECT_TEMPLATE_VERSION,
  filmChatChannelTemplates,
  filmProjectTemplate,
} from './project-templates.js'
import {
  type CalendarSyncOptions,
  calendarParticipantSignature,
  createCalendarEventForTask,
  deleteCalendarEventForTask,
  refreshMeetingRoomStatusForTask,
  updateCalendarEventForTask,
} from './calendar.js'

const ADMIN_NAMES = new Set(['方芸', '朱振华'])

type ActorContext = Pick<User, 'id'> & CalendarSyncOptions
type ViewerContext = Pick<User, 'id' | 'role'> & CalendarSyncOptions
type BackgroundJobEventType = Extract<
  AgentEventLog['eventType'],
  'task_notification_error' | 'film_template_initialization_error'
>

const meetingRoomStatusRefreshTimestamps = new Map<string, number>()
const filmProjectInitializationJobs = new Map<string, Promise<void>>()

function provider() {
  return getResourceProvider()
}

function newEntityId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`
}

function runBackgroundJob(
  label: string,
  work: () => Promise<void>,
  context?: {
    eventType?: BackgroundJobEventType
    businessType?: AgentEventLog['businessType']
    businessId?: string
    actorId?: string
    chatId?: string
  },
): void {
  void work().catch(async (err) => {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[${label}]`, message)
    if (!context?.eventType || !context.businessType || !context.businessId) return
    await logAgentEvent({
      eventType: context.eventType,
      businessType: context.businessType,
      businessId: context.businessId,
      actorId: context.actorId,
      chatId: context.chatId,
      status: 'error',
      errorMessage: message,
    }).catch((logErr) => {
      console.error('[background-job-log]', logErr instanceof Error ? logErr.message : logErr)
    })
  })
}

export interface TaskResource {
  id: string
  title: string
  type: 'prd' | 'knowledge' | 'delivery' | 'doc' | 'wiki' | 'resource' | 'other'
  source: 'task' | 'delivery' | 'resourceIndex' | 'serverFile'
  url?: string
  resourceId?: string
  fileId?: string
  taskId?: string
  fileName?: string
  fileSize?: number
  mimeType?: string
  uploadedBy?: string
  uploadedAt?: string
  kind?: ServerFileMetadata['kind']
  storageProvider?: ServerFileMetadata['storageProvider']
  driveFileToken?: string
  driveFileUrl?: string
  previewUrl?: string
  permissionStatus?: ServerFileMetadata['permissionStatus']
  submittedAt?: string
  accepted?: boolean
}

export async function initializeDataSource(): Promise<void> {
  await initializeResourceProvider()
  await reconcileMemberRoles()
}

export async function listMembers() {
  return provider().listMembers()
}

export async function upsertMember(member: Member): Promise<Member> {
  return provider().upsertMember(member)
}

export async function reconcileMemberRoles(): Promise<{ updated: number }> {
  const [members, projects] = await Promise.all([provider().listMembers(), provider().listProjects()])
  const ownerIds = new Set(projects.map((project) => project.ownerId))
  let updated = 0

  for (const member of members) {
    const role = ADMIN_NAMES.has(member.name) ? 'Admin' : ownerIds.has(member.id) ? 'ProjectOwner' : 'TaskOwner'
    if (member.role === role) continue
    await provider().upsertMember({ ...member, role })
    updated += 1
  }

  return { updated }
}

export async function getMe() {
  return provider().getMe()
}

export async function listTasks(): Promise<Task[]> {
  return (await provider().listTasks()).map(normalizeTask)
}

export async function listOperationalTasks(actor?: ActorContext): Promise<Task[]> {
  const [rawTasks, projects] = await Promise.all([listTasks(), listProjects()])
  const tasks = await refreshMeetingRoomStatuses(rawTasks, projects, actor)
  const activeProjectIds = new Set(projects.filter((project) => project.status !== 'archived').map((project) => project.id))
  return tasks.filter((task) => task.status !== 'archived' && activeProjectIds.has(task.projectId))
}

export async function syncTaskCalendar(id: string, actorId?: string): Promise<Task | null> {
  const task = await getTask(id)
  if (!task) return null
  const project = await getProject(task.projectId)
  if (!project) return task
  return syncCalendarEventForTask(task, project, actorId ? { id: actorId } : undefined)
}

export async function syncOperationalTaskCalendars(actorId?: string): Promise<{ synced: number; skipped: number; errors: number }> {
  const [tasks, projects] = await Promise.all([listTasks(), listProjects()])
  const projectById = new Map(projects.map((project) => [project.id, project]))
  let synced = 0
  let skipped = 0
  let errors = 0

  for (const task of tasks) {
    const project = projectById.get(task.projectId)
    if (!project) {
      skipped += 1
      continue
    }
    const updated = await syncCalendarEventForTask(task, project, actorId ? { id: actorId } : undefined)
    if (updated.calendarStatus === 'error') errors += 1
    else if (updated.calendarStatus === 'scheduled' || task.calendarEventId) synced += 1
    else skipped += 1
  }

  return { synced, skipped, errors }
}

export async function getTask(id: string): Promise<Task | undefined> {
  const task = await provider().getTask(id)
  return task ? normalizeTask(task) : undefined
}

export async function createTask(body: Partial<Task>, actor?: ActorContext): Promise<Task> {
  const collaboratorIds = normalizeCollaboratorIds(body.collaboratorIds, body.contactId)
  const activationStatus = body.activationStatus ?? 'active'
  const taskType = body.taskType ?? 'task'
  const status: TaskStatus =
    activationStatus === 'draft'
      ? 'todo'
      : taskType === 'meeting'
        ? body.status && body.status !== 'pending_confirmation'
          ? body.status
          : 'todo'
        : 'pending_confirmation'
  const task: Task = {
    id: body.id ?? newEntityId('t'),
    projectId: body.projectId!,
    okrId: body.okrId,
    parentTaskId: body.parentTaskId,
    nodeType: body.nodeType ?? (body.parentTaskId ? 'subtask' : 'task'),
    sortOrder: body.sortOrder,
    templateNodeId: body.templateNodeId,
    activationStatus,
    taskType,
    chatChannelId: body.chatChannelId,
    title: body.title!,
    assigneeId: body.assigneeId!,
    contactId: collaboratorIds[0],
    collaboratorIds,
    status,
    confirmationStatus:
      status === 'pending_confirmation' ? 'waiting' : taskType === 'meeting' ? 'accepted' : undefined,
    confirmedAt: undefined,
    confirmedBy: undefined,
    rejectedReason: undefined,
    createdById: actor?.id ?? body.createdById,
    progress: 0,
    startDate: body.startDate,
    meetingStartAt: body.meetingStartAt,
    meetingEndAt: body.meetingEndAt,
    meetingRoomId: body.meetingRoomId,
    meetingRoomName: body.meetingRoomName,
    meetingRoomStatus: body.meetingRoomId ? 'none' : undefined,
    meetingRoomError: undefined,
    calendarStatus: body.calendarStatus ?? 'none',
    dueDate: body.dueDate ?? new Date().toISOString().slice(0, 10),
    prdLink: body.prdLink,
    kbLink: body.kbLink,
    resourceRequirement: body.resourceRequirement,
    deliveryRequirement: body.deliveryRequirement,
    deliveries: [],
  }

  const created = await provider().createTask(task)
  const project = await getProject(created.projectId)
  let normalized = normalizeTask(created)
  if (project) normalized = normalizeTask(await ensureTaskStorageForTask(normalized, project))
  if (project) normalized = await syncCalendarEventForTask(normalized, project, actor)
  if (normalized.parentTaskId) {
    await recomputeAncestorProgressFromRefs([{ parentTaskId: normalized.parentTaskId, projectId: normalized.projectId }])
  }
  if (normalized.activationStatus !== 'draft') {
    runBackgroundJob(
      'task-created-notifications',
      async () => {
        if (normalized.taskType !== 'meeting') await notifyTaskCreated(normalized)
        if (project) await notifyProjectChat(normalized, 'created')
      },
      { eventType: 'task_notification_error', businessType: 'task', businessId: normalized.id, actorId: actor?.id },
    )
  }
  return normalized
}

export async function updateTask(id: string, updates: Partial<Task>, actor?: ActorContext): Promise<Task | null> {
  const previous = await getTask(id)
  if (!previous) return null
  if (isAssigneeChanged(previous, updates) && previous.status === 'done') {
    throw new Error('Completed task assignee cannot be changed')
  }
  if (updates.status === 'done' && previous.deliveries.length === 0) {
    throw new Error('Submit a delivery before completing the task')
  }
  const assigneeTransferred = isAssigneeTransferred(previous, updates)
  const normalizedUpdates = normalizeTaskUpdates(
    assigneeTransferred ? withAssigneeTransferConfirmation(updates) : updates,
  )
  const updated = await provider().updateTask(id, normalizedUpdates)
  if (updated) {
    const project = await getProject(updated.projectId)
    let normalized = normalizeTask(updated)
    if (project) normalized = normalizeTask(await ensureTaskStorageForTask(normalized, project))
    if (project && !shouldSkipCalendarSyncAfterMeetingCompletion(previous, normalized, normalizedUpdates)) {
      normalized = await syncCalendarEventForTask(normalized, project, actor, previous)
    }
    if ('status' in normalizedUpdates || 'progress' in normalizedUpdates || 'parentTaskId' in normalizedUpdates || 'projectId' in normalizedUpdates) {
      await recomputeAncestorProgressFromRefs([
        { parentTaskId: previous.parentTaskId, projectId: previous.projectId },
        { parentTaskId: normalized.parentTaskId, projectId: normalized.projectId },
      ])
    }
    if (previous.activationStatus === 'draft' && normalized.activationStatus !== 'draft') {
      runBackgroundJob(
        'task-draft-activation-notifications',
        async () => {
          await notifyTaskCreated(normalized)
          await notifyProjectChat(normalized, 'created', previous)
        },
        { eventType: 'task_notification_error', businessType: 'task', businessId: normalized.id, actorId: actor?.id },
      )
    } else if (assigneeTransferred && normalized.activationStatus !== 'draft') {
      runBackgroundJob(
        'task-assignee-transfer-notifications',
        async () => {
          await notifyTaskAssigneeTransferRequested(normalized, previous)
          await notifyProjectChat(normalized, 'updated', previous)
        },
        { eventType: 'task_notification_error', businessType: 'task', businessId: normalized.id, actorId: actor?.id },
      )
    } else {
      runBackgroundJob(
        'task-updated-notifications',
        async () => {
          await notifyTaskUpdated(normalized, previous)
          await notifyProjectChat(normalized, 'updated', previous)
        },
        { eventType: 'task_notification_error', businessType: 'task', businessId: normalized.id, actorId: actor?.id },
      )
    }
    return normalized
  }
  return null
}

function isAssigneeChanged(previous: Task, updates: Partial<Task>): boolean {
  return Boolean(updates.assigneeId && updates.assigneeId !== previous.assigneeId)
}

function isAssigneeTransferred(previous: Task, updates: Partial<Task>): boolean {
  return Boolean(
    isAssigneeChanged(previous, updates) &&
      previous.status !== 'done' &&
      previous.status !== 'archived',
  )
}

function withAssigneeTransferConfirmation(updates: Partial<Task>): Partial<Task> {
  return {
    ...updates,
    status: 'pending_confirmation',
    confirmationStatus: 'waiting',
    progress: 0,
    confirmedAt: undefined,
    confirmedBy: undefined,
    rejectedReason: undefined,
  }
}

export async function confirmTask(
  id: string,
  actor: Pick<User, 'id'> | { openId?: string; userId?: string; unionId?: string },
  input: { action: 'accept' | 'reject'; reason?: string },
): Promise<Task | null> {
  const [task, members] = await Promise.all([getTask(id), listMembers()])
  if (!task) return null
  const actorId =
    'id' in actor
      ? actor.id
      : members.find(
          (member) =>
            (Boolean(actor.openId) && member.openId === actor.openId) ||
            (Boolean(actor.userId) && member.userId === actor.userId) ||
            (Boolean(actor.unionId) && member.unionId === actor.unionId),
        )?.id
  if (!actorId || actorId !== task.assigneeId) {
    throw new Error('Only the task assignee can confirm this task')
  }

  const now = new Date().toISOString()
  const updates: Partial<Task> =
    input.action === 'accept'
      ? {
          status: 'todo',
          progress: 0,
          confirmationStatus: 'accepted',
          confirmedAt: now,
          confirmedBy: actorId,
          rejectedReason: undefined,
        }
      : {
          status: 'pending_confirmation',
          progress: 0,
          confirmationStatus: 'rejected',
          rejectedReason: input.reason ?? '',
        }

  const updated = await provider().updateTask(id, updates)
  if (!updated) return null
  let normalized = normalizeTask(updated)
  const project = await getProject(normalized.projectId)
  if (project) normalized = await syncCalendarEventForTask(normalized, project, { id: actorId }, task)
  await recomputeAncestorProgressFromRefs([{ parentTaskId: normalized.parentTaskId, projectId: normalized.projectId }])
  runBackgroundJob(
    'task-confirmation-notifications',
    async () => {
      await notifyTaskConfirmationResult(normalized, input.action, input.reason)
      await notifyProjectChat(normalized, input.action === 'accept' ? 'confirmed' : 'rejected', task)
    },
    { eventType: 'task_notification_error', businessType: 'task', businessId: normalized.id, actorId },
  )
  await logAgentEvent({
    eventType: input.action === 'accept' ? 'task_confirmation_accepted' : 'task_confirmation_rejected',
    businessType: 'task',
    businessId: id,
    actorId,
    status: 'success',
  })
  return normalized
}

export async function listTaskResources(id: string, viewer?: Pick<User, 'id' | 'role'>): Promise<TaskResource[] | null> {
  const [task, allTasks] = await Promise.all([getTask(id), listTasks()])
  if (!task) return null

  const [resourceIndex, serverFiles, project] = await Promise.all([
    listResourceIndex(),
    listServerFiles(),
    getProject(task.projectId),
  ])
  const canViewNestedTask = (candidate: Task) =>
    !viewer || isProjectManager(project, viewer) || isRelatedTask(candidate, viewer.id)

  const descendantTasks = collectTaskDescendants(task.id, allTasks).filter(canViewNestedTask)
  return [
    ...resourcesForTask(task, resourceIndex, serverFiles, { viewer, project }),
    ...descendantTasks.flatMap((child) =>
      resourcesForTask(child, resourceIndex, serverFiles, { viewer, project }).map((resource) => ({
        ...resource,
        id: `${child.id}:${resource.id}`,
        title: `${child.title} / ${resource.title}`,
      })),
    ),
  ]
}

function taskLinkResources(task: Task, context?: ResourceVisibilityContext): TaskResource[] {
  const resources: TaskResource[] = []
  const canOpenTaskRoot = isProjectManager(context?.project, context?.viewer)
  if (task.prdLink) {
    resources.push({
      id: `${task.id}:prd`,
      title: '需求文档',
      type: 'prd',
      source: 'task',
      url: task.prdLink,
    })
  }
  if (task.kbLink) {
    resources.push({
      id: `${task.id}:kb`,
      title: '资料链接',
      type: 'knowledge',
      source: 'task',
      url: task.kbLink,
    })
  }
  if (task.wikiUrl && canOpenTaskRoot) {
    resources.push({
      id: `${task.id}:wiki-storage`,
      title: '任务文件区',
      type: 'wiki',
      source: 'task',
      url: task.wikiUrl,
    })
  }
  if (task.resourceRequirement) {
    resources.push({
      id: `${task.id}:resource-requirement`,
      title: `任务所需资源：${task.resourceRequirement}`,
      type: 'other',
      source: 'task',
    })
  }
  if (task.deliveryRequirement) {
    resources.push({
      id: `${task.id}:delivery-requirement`,
      title: `交付物要求：${task.deliveryRequirement}`,
      type: 'other',
      source: 'task',
    })
  }
  if (task.calendarEventId || task.calendarEventUrl) {
    resources.push({
      id: `${task.id}:calendar-event`,
      title:
        task.calendarStatus === 'scheduled'
          ? task.taskType === 'meeting'
            ? '飞书会议日程'
            : '飞书日历事项'
          : `日历事项状态：${task.calendarStatus ?? '未创建'}`,
      type: 'other',
      source: 'task',
      url: task.calendarEventUrl,
    })
  }
  if (task.driveFolderUrl && canOpenTaskRoot) {
    resources.push({
      id: `${task.id}:drive-storage`,
      title: '任务文件夹',
      type: 'other',
      source: 'task',
      url: task.driveFolderUrl,
    })
  } else {
    if (task.resourceFolderUrl) {
      resources.push({
        id: `${task.id}:drive-resources`,
        title: '资料文件夹',
        type: 'resource',
        source: 'task',
        url: task.resourceFolderUrl,
      })
    }
    if (task.deliveryFolderUrl) {
      resources.push({
        id: `${task.id}:drive-deliveries`,
        title: '交付文件夹',
        type: 'other',
        source: 'task',
        url: task.deliveryFolderUrl,
      })
    }
  }
  return resources
}

type ResourceVisibilityContext = {
  viewer?: Pick<User, 'id' | 'role'>
  project?: Project
}

function resourcesForTask(
  task: Task,
  resourceIndex: ResourceIndexEntry[],
  serverFiles: ServerFileMetadata[],
  context?: ResourceVisibilityContext,
): TaskResource[] {
  const indexed = resourceIndex
    .filter((entry) => entry.businessType === 'task' && entry.businessId === task.id)
    .map((entry): TaskResource => {
      const url = /^https?:\/\//i.test(entry.resourceId) ? entry.resourceId : undefined
      return {
        id: entry.id,
        title: resourceTitle(entry),
        type: entry.kind === 'doc' ? 'doc' : entry.kind === 'wiki_node' ? 'wiki' : 'other',
        source: 'resourceIndex',
        url,
        resourceId: entry.resourceId,
      }
    })

  const deliveryFileIds = new Set(task.deliveries.map((delivery) => delivery.fileId).filter((fileId): fileId is string => Boolean(fileId)))
  const storedFiles = serverFiles
    .filter((file) => file.taskId === task.id && (file.kind !== 'delivery' || !deliveryFileIds.has(file.fileId)))
    .map((file): TaskResource => ({
      id: file.fileId,
      title: file.fileName,
      type: file.kind === 'delivery' ? 'delivery' : 'resource',
      source: 'serverFile',
      url: serverFileOpenUrl(file.fileId),
      fileId: file.fileId,
      taskId: file.taskId,
      fileName: file.fileName,
      fileSize: file.fileSize,
      mimeType: file.mimeType,
      uploadedBy: file.uploadedBy,
      uploadedAt: file.createdAt,
      kind: file.kind,
      storageProvider: file.storageProvider,
      driveFileToken: file.driveFileToken,
      driveFileUrl: file.driveFileUrl,
      previewUrl: file.previewUrl,
      permissionStatus: effectivePermissionStatus(task, file.permissionStatus),
      submittedAt: file.kind === 'delivery' ? file.createdAt.slice(0, 10) : undefined,
      accepted: file.kind === 'delivery' ? false : undefined,
    }))

  return [
    ...taskLinkResources(task, context),
    ...task.deliveries.map((delivery): TaskResource => ({
      id: delivery.id,
      title: deliveryResourceTitle(delivery),
      type: 'delivery',
      source: 'delivery',
      url: delivery.url,
      fileId: delivery.fileId,
      taskId: delivery.taskId,
      fileName: delivery.fileName,
      fileSize: delivery.fileSize,
      mimeType: delivery.mimeType,
      uploadedBy: delivery.uploadedBy,
      uploadedAt: delivery.uploadedAt ?? delivery.createdAt,
      kind: delivery.kind,
      storageProvider: delivery.storageProvider,
      driveFileToken: delivery.driveFileToken,
      driveFileUrl: delivery.driveFileUrl,
      previewUrl: delivery.previewUrl,
      permissionStatus: effectivePermissionStatus(task, delivery.permissionStatus),
      submittedAt: delivery.submittedAt,
      accepted: delivery.accepted,
    })),
    ...storedFiles,
    ...indexed,
  ]
}

function effectivePermissionStatus(
  task: Pick<Task, 'permissionStatus' | 'permissionError'>,
  status?: PermissionStatusLike,
): PermissionStatusLike | undefined {
  if (status === 'error' && task.permissionStatus === 'synced') return 'synced'
  return status
}

type PermissionStatusLike = ServerFileMetadata['permissionStatus']

function deliveryResourceTitle(delivery: Delivery): string {
  const title = delivery.fileName ?? delivery.note ?? delivery.url
  if (delivery.fileName && delivery.note) return `${delivery.fileName} (${delivery.note})`
  return title
}

function collectTaskDescendants(taskId: string, allTasks: Task[]): Task[] {
  const childrenByParentId = new Map<string, Task[]>()
  for (const task of allTasks) {
    if (!task.parentTaskId) continue
    const children = childrenByParentId.get(task.parentTaskId) ?? []
    children.push(task)
    childrenByParentId.set(task.parentTaskId, children)
  }

  const descendants: Task[] = []
  const seen = new Set<string>()
  const queue = [...(childrenByParentId.get(taskId) ?? [])]
  while (queue.length) {
    const child = queue.shift()!
    if (seen.has(child.id)) continue
    seen.add(child.id)
    descendants.push(child)
    queue.push(...(childrenByParentId.get(child.id) ?? []))
  }
  return descendants
}

function shouldHaveCalendarEvent(task: Task, project: Project): boolean {
  if (project.status === 'archived') return false
  if (task.activationStatus === 'draft') return false
  if (task.status === 'archived' || task.status === 'pending_confirmation') return false
  if (task.confirmationStatus === 'waiting' || task.confirmationStatus === 'rejected') return false
  if (task.taskType === 'meeting') return Boolean(task.meetingStartAt)
  return Boolean(task.dueDate)
}

function clearCalendarFields(): Partial<Task> {
  return {
    calendarEventId: undefined,
    calendarId: undefined,
    calendarAuthType: undefined,
    calendarOrganizerId: undefined,
    calendarEventUrl: undefined,
    calendarStatus: 'none',
    calendarError: undefined,
    meetingRoomStatus: 'none',
    meetingRoomError: undefined,
  }
}

function shouldReconcileCalendarAttendees(previous: Task | undefined, task: Task, project: Project): boolean {
  if (!previous) return false
  if (previous.taskType !== task.taskType) return true
  return calendarParticipantSignature(previous, project) !== calendarParticipantSignature(task, project)
}

async function syncCalendarEventForTask(
  task: Task,
  project: Project,
  actor?: ActorContext,
  previous?: Task,
): Promise<Task> {
  const actorId = actor?.id
  if (!shouldHaveCalendarEvent(task, project)) {
    if (!task.calendarEventId) return task
    try {
      await deleteCalendarEventForTask(task, { userAccessToken: actor?.userAccessToken })
      const cleared = await provider().updateTask(task.id, clearCalendarFields())
      await logAgentEvent({
        eventType: task.taskType === 'meeting' ? 'meeting_event_deleted' : 'task_calendar_event_deleted',
        businessType: 'task',
        businessId: task.id,
        actorId,
        status: 'success',
      })
      return normalizeTask(cleared ?? { ...task, ...clearCalendarFields() })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete calendar event'
      const withCalendarError = await provider().updateTask(task.id, {
        calendarStatus: 'error',
        calendarError: message,
      })
      await logAgentEvent({
        eventType: task.taskType === 'meeting' ? 'meeting_event_delete_error' : 'task_calendar_event_delete_error',
        businessType: 'task',
        businessId: task.id,
        actorId,
        status: 'error',
        errorMessage: message,
      })
      return normalizeTask(withCalendarError ?? { ...task, calendarStatus: 'error', calendarError: message })
    }
  }

  try {
    const members = await listMembers()
    const calendarEvent = task.calendarEventId
      ? await updateCalendarEventForTask(task, project, members, actor ? { ...actor, previousTask: previous } : { previousTask: previous })
      : await createCalendarEventForTask(task, project, members, actor)
    const meetingRoomStatus =
      task.taskType === 'meeting' && task.meetingRoomId ? (calendarEvent.meetingRoomStatus ?? 'reserved') : 'none'
    const withCalendar = await provider().updateTask(task.id, {
      calendarEventId: calendarEvent.eventId,
      calendarId: calendarEvent.calendarId,
      calendarAuthType: calendarEvent.authType,
      calendarOrganizerId: calendarEvent.authType === 'user' ? actorId : undefined,
      calendarEventUrl: calendarEvent.url,
      calendarStatus: 'scheduled',
      calendarError: undefined,
      meetingRoomStatus,
      meetingRoomError:
        meetingRoomStatus === 'pending' || meetingRoomStatus === 'error' ? calendarEvent.meetingRoomError : undefined,
    })
    await logAgentEvent({
      eventType: task.calendarEventId
        ? task.taskType === 'meeting'
          ? 'meeting_event_updated'
          : shouldReconcileCalendarAttendees(previous, task, project)
            ? 'task_calendar_event_attendees_synced'
            : 'task_calendar_event_updated'
        : task.taskType === 'meeting'
          ? 'meeting_event_created'
          : 'task_calendar_event_created',
      businessType: 'task',
      businessId: task.id,
      actorId,
      status: 'success',
    })
    return normalizeTask(
      withCalendar ?? {
        ...task,
        calendarEventId: calendarEvent.eventId,
        calendarId: calendarEvent.calendarId,
        calendarAuthType: calendarEvent.authType,
        calendarOrganizerId: calendarEvent.authType === 'user' ? actorId : undefined,
        calendarEventUrl: calendarEvent.url,
        calendarStatus: 'scheduled',
        calendarError: undefined,
        meetingRoomStatus,
        meetingRoomError:
          meetingRoomStatus === 'pending' || meetingRoomStatus === 'error' ? calendarEvent.meetingRoomError : undefined,
      },
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to sync calendar event'
    const withCalendarError = await provider().updateTask(task.id, {
      calendarStatus: 'error',
      calendarError: message,
      meetingRoomStatus: task.taskType === 'meeting' && task.meetingRoomId ? 'error' : task.meetingRoomStatus,
      meetingRoomError: task.taskType === 'meeting' && task.meetingRoomId ? message : task.meetingRoomError,
    })
    await logAgentEvent({
      eventType: task.calendarEventId
        ? task.taskType === 'meeting'
          ? 'meeting_event_update_error'
          : 'task_calendar_event_update_error'
        : task.taskType === 'meeting'
          ? 'meeting_event_error'
          : 'task_calendar_event_error',
      businessType: 'task',
      businessId: task.id,
      actorId,
      status: 'error',
      errorMessage: message,
    })
    return normalizeTask(
      withCalendarError ?? {
        ...task,
        calendarStatus: 'error',
        calendarError: message,
        meetingRoomStatus: task.taskType === 'meeting' && task.meetingRoomId ? 'error' : task.meetingRoomStatus,
        meetingRoomError: task.taskType === 'meeting' && task.meetingRoomId ? message : task.meetingRoomError,
      },
    )
  }
}

async function refreshMeetingRoomStatuses(
  tasks: Task[],
  projects: Project[],
  actor?: ActorContext,
): Promise<Task[]> {
  const projectById = new Map(projects.map((project) => [project.id, project]))
  return Promise.all(
    tasks.map((task) => {
      const project = projectById.get(task.projectId)
      return project ? refreshMeetingRoomStatus(task, project, actor) : task
    }),
  )
}

async function refreshMeetingRoomStatus(task: Task, project: Project, actor?: ActorContext): Promise<Task> {
  if (!shouldRefreshMeetingRoomStatus(task)) return task
  if (isMeetingRoomRefreshThrottled(task.id)) return task
  meetingRoomStatusRefreshTimestamps.set(task.id, Date.now())

  try {
    if (actor?.userAccessToken && task.calendarAuthType !== 'user') {
      return await syncCalendarEventForTask(task, project, actor)
    }
    const reservation = await refreshMeetingRoomStatusForTask(task, actor)
    if (reservation.status === task.meetingRoomStatus && reservation.error === task.meetingRoomError) return task
    const updated = await provider().updateTask(task.id, {
      meetingRoomStatus: reservation.status,
      meetingRoomError:
        reservation.status === 'pending' || reservation.status === 'error' ? reservation.error : undefined,
    })
    return normalizeTask(updated ?? { ...task, meetingRoomStatus: reservation.status, meetingRoomError: reservation.error })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to refresh meeting room status'
    const updated = await provider().updateTask(task.id, {
      meetingRoomStatus: 'error',
      meetingRoomError: message,
    })
    return normalizeTask(updated ?? { ...task, meetingRoomStatus: 'error', meetingRoomError: message })
  }
}

function shouldRefreshMeetingRoomStatus(task: Task): boolean {
  if (task.taskType !== 'meeting') return false
  if (!task.calendarEventId || !task.meetingRoomId) return false
  if (task.status === 'archived' || task.activationStatus === 'draft') return false
  return task.meetingRoomStatus !== 'reserved'
}

function isMeetingRoomRefreshThrottled(taskId: string): boolean {
  const last = meetingRoomStatusRefreshTimestamps.get(taskId)
  if (!last) return false
  const interval = Number(process.env.FEISHU_MEETING_ROOM_STATUS_REFRESH_INTERVAL_MS ?? 60_000)
  const normalized = Number.isFinite(interval) && interval > 0 ? interval : 60_000
  return Date.now() - last < normalized
}

async function deleteCalendarEventsForTasks(tasks: Task[], actorId?: string): Promise<{ deleted: number; errors: number }> {
  let deleted = 0
  let errors = 0
  for (const task of tasks) {
    if (!task.calendarEventId) continue
    try {
      await deleteCalendarEventForTask(task)
      deleted += 1
      await logAgentEvent({
        eventType: task.taskType === 'meeting' ? 'meeting_event_deleted' : 'task_calendar_event_deleted',
        businessType: 'task',
        businessId: task.id,
        actorId,
        status: 'success',
      })
    } catch (err) {
      errors += 1
      await logAgentEvent({
        eventType: task.taskType === 'meeting' ? 'meeting_event_delete_error' : 'task_calendar_event_delete_error',
        businessType: 'task',
        businessId: task.id,
        actorId,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Failed to delete calendar event',
      })
    }
  }
  return { deleted, errors }
}

async function recomputeAncestorProgressFromRefs(refs: Array<{ parentTaskId?: string; projectId: string }>): Promise<number> {
  const allTasks = await listTasks()
  const taskById = new Map(allTasks.map((task) => [task.id, task]))
  let updatedCount = 0

  for (const ref of refs) {
    let current = ref.parentTaskId ? taskById.get(ref.parentTaskId) : undefined
    const seen = new Set<string>()

    while (current && current.projectId === ref.projectId && !seen.has(current.id)) {
      seen.add(current.id)
      const children = [...taskById.values()].filter(
        (task) => task.parentTaskId === current!.id && task.projectId === current!.projectId && task.status !== 'archived',
      )
      const updates = parentAggregateUpdates(current, children)
      if (current.progress !== updates.progress || current.status !== updates.status || current.confirmationStatus !== updates.confirmationStatus) {
        const previousParent = current
        const updated = await provider().updateTask(current.id, updates)
        current = normalizeTask(updated ?? { ...current, ...updates })
        const project = await getProject(current.projectId)
        if (project && !shouldSkipCalendarSyncAfterMeetingCompletion(previousParent, current, updates)) {
          current = await syncCalendarEventForTask(current, project)
        }
        taskById.set(current.id, current)
        updatedCount += 1
      }
      current = current.parentTaskId ? taskById.get(current.parentTaskId) : undefined
    }
  }

  return updatedCount
}

function parentAggregateUpdates(current: Task, children: Task[]): Pick<Task, 'progress' | 'status' | 'confirmationStatus'> {
  if (!children.length) {
    const status: TaskStatus =
      current.status === 'pending_confirmation' || current.status === 'blocked' || current.status === 'archived'
        ? current.status
        : 'todo'
    return {
      progress: 0,
      status,
      confirmationStatus: status === 'todo' ? 'accepted' : current.confirmationStatus,
    }
  }

  const doneChildren = children.filter((task) => task.status === 'done').length
  const progress = roundProgress((doneChildren / children.length) * 100)
  const allDone = doneChildren === children.length
  const status: TaskStatus = allDone
    ? 'done'
    : current.status === 'pending_confirmation' || current.status === 'blocked'
      ? current.status
      : doneChildren > 0
        ? 'doing'
        : 'todo'
  return {
    progress: allDone ? 100 : progress,
    status,
    confirmationStatus: status === 'done' || status === 'todo' ? 'accepted' : current.confirmationStatus,
  }
}

function roundProgress(value: number): number {
  return Math.round(value * 10) / 10
}

function resourceTitle(entry: ResourceIndexEntry): string {
  if (entry.kind === 'doc') return '飞书文档'
  if (entry.kind === 'wiki_node') return '资料链接'
  return entry.businessType === 'task' ? '任务关联资料' : '关联资料'
}

export async function deleteTask(id: string): Promise<boolean> {
  const [allTasks, allDeliveries, allServerFiles] = await Promise.all([listTasks(), provider().listDeliveries(), listServerFiles()])
  const root = allTasks.find((task) => task.id === id)
  if (!root) return false
  const parentRef = { parentTaskId: root.parentTaskId, projectId: root.projectId }

  const tasksToDelete = [root, ...collectTaskDescendants(id, allTasks)]
  const taskIds = new Set(tasksToDelete.map((task) => task.id))
  const deliveries = allDeliveries.filter((delivery) => taskIds.has(delivery.taskId))
  const serverFiles = allServerFiles.filter((file) => taskIds.has(file.taskId))

  await deleteCalendarEventsForTasks(tasksToDelete)
  await deleteDeliveriesById(deliveries.map((delivery) => delivery.id))
  await deleteServerFilesById(serverFiles.map((file) => file.fileId))
  await deleteTasksById(orderTasksForDeletion(tasksToDelete).map((task) => task.id))
  await recomputeAncestorProgressFromRefs([parentRef])
  return true
}

export async function addDelivery(
  taskId: string,
  input: {
    url: string
    note?: string
    fileToken?: string
    fileName?: string
    fileType?: string
    fileSize?: number
    backupPath?: string
    remoteParentType?: Delivery['remoteParentType']
    remoteParentToken?: string
    remoteParentUrl?: string
    storageProvider?: Delivery['storageProvider']
    driveFileToken?: string
    driveFileUrl?: string
    driveParentFolderToken?: string
    previewDocToken?: string
    previewUrl?: string
    permissionStatus?: Delivery['permissionStatus']
    permissionError?: string
    lastPermissionSyncedAt?: string
    storagePath?: string
    uploadedAt?: string
    fileId?: string
    projectId?: string
    kind?: 'delivery'
    mimeType?: string
    uploadedBy?: string
    createdAt?: string
  },
  submitter?: Pick<User, 'id'>,
): Promise<Task | null> {
  const me = submitter ?? (await getMe())
  const delivery: Delivery = {
    id: newEntityId('dl'),
    taskId,
    fileId: input.fileId,
    projectId: input.projectId,
    kind: input.kind,
    submitterId: me.id,
    url: input.url,
    note: input.note ?? '',
    submittedAt: new Date().toISOString().slice(0, 10),
    accepted: false,
    fileToken: input.fileToken,
    fileName: input.fileName,
    mimeType: input.mimeType,
    fileType: input.fileType,
    fileSize: input.fileSize,
    backupPath: input.backupPath,
    remoteParentType: input.remoteParentType,
    remoteParentToken: input.remoteParentToken,
    remoteParentUrl: input.remoteParentUrl,
    storageProvider: input.storageProvider,
    driveFileToken: input.driveFileToken,
    driveFileUrl: input.driveFileUrl,
    driveParentFolderToken: input.driveParentFolderToken,
    previewDocToken: input.previewDocToken,
    previewUrl: input.previewUrl,
    permissionStatus: input.permissionStatus,
    permissionError: input.permissionError,
    lastPermissionSyncedAt: input.lastPermissionSyncedAt,
    storagePath: input.storagePath,
    uploadedAt: input.uploadedAt,
    uploadedBy: input.uploadedBy,
    createdAt: input.createdAt,
  }

  const updated = await provider().addDelivery(taskId, delivery)
  if (updated) {
    runBackgroundJob(
      'delivery-notifications',
      () => notifyDeliveryPending(updated, delivery),
      { eventType: 'task_notification_error', businessType: 'task', businessId: taskId, actorId: me.id },
    )
  }
  return updated
}

export async function deleteDelivery(taskId: string, deliveryId: string): Promise<Task | null> {
  const [task, allDeliveries] = await Promise.all([getTask(taskId), provider().listDeliveries()])
  if (!task) return null

  const delivery =
    task.deliveries.find((item) => item.id === deliveryId) ??
    allDeliveries.find((item) => item.id === deliveryId && item.taskId === taskId)
  if (!delivery) return null

  const serverFile = delivery.fileId ? await getServerFile(delivery.fileId) : undefined
  const driveFileToken = delivery.driveFileToken ?? serverFile?.driveFileToken
  if (driveFileToken) {
    try {
      await deleteDriveNode(driveFileToken, 'file')
    } catch (err) {
      if (!isAlreadyDeletedDriveNodeError(err)) throw err
    }
  } else if (serverFile?.storagePath) {
    await deleteStoredServerFile(serverFile)
  }

  const updated = await provider().updateTask(taskId, {
    deliveries: task.deliveries.filter((item) => item.id !== deliveryId),
  })
  await provider().deleteDelivery(deliveryId).catch((err) => {
    const message = err instanceof Error ? err.message : String(err)
    if (!message.includes('RecordIdNotFound') && !message.includes('1254043')) throw err
  })
  if (delivery.fileId) await deleteServerFilesById([delivery.fileId])
  return updated ? normalizeTask(updated) : normalizeTask({ ...task, deliveries: task.deliveries.filter((item) => item.id !== deliveryId) })
}

function isAlreadyDeletedDriveNodeError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /not\s*found|not\s*exist|does\s*not\s*exist|deleted?|970005|981007|10610(04|08)|file token/i.test(message)
}

export async function listProjects(): Promise<Project[]> {
  return (await provider().listProjects()).map(normalizeProject)
}

export async function listOkrs() {
  return provider().listOkrs()
}

export async function getProject(id: string): Promise<Project | undefined> {
  const project = await provider().getProject(id)
  return project ? normalizeProject(project) : undefined
}

export async function updateProject(id: string, updates: Partial<Project>): Promise<Project | null> {
  const normalizedUpdates = normalizeProjectUpdates(updates)
  const updated = await provider().updateProject(id, normalizedUpdates)
  if (!updated) return null
  if (normalizedUpdates.status === 'archived') {
    const archived = await archiveProjectRuntime(id, normalizeProject(updated))
    return archived.project
  }
  await reconcileMemberRoles()
  const stored = await ensureProjectMemberFoldersForProject(await ensureProjectStorageForProject(normalizeProject(updated)))
  if (stored.status === 'archived') return stored
  const chatted = await ensureProjectChat(stored)
  if (chatted.projectType === 'film') {
    return initializeFilmProjectRuntime(chatted)
  }
  await ensureProjectChatChannels(chatted)
  return chatted
}

export type ProjectDeleteResult =
  | {
      action: 'archived'
      project: Project
      archived: { tasks: number }
      chat?: { action: 'none' | 'dissolved' | 'error'; chatId?: string; error?: string }
      chatChannels?: { dissolved: number; errors: number; updated: number; deleted: number }
    }
  | {
      action: 'deleted'
      deleted: {
        projects: number
        tasks: number
        deliveries: number
        okrs: number
      }
      chat?: { action: 'none' | 'dissolved' | 'error'; chatId?: string; error?: string }
      chatChannels?: { dissolved: number; errors: number; deleted: number }
    }

export interface ProjectDrivePurgeResult {
  projectId: string
  projectName: string
  driveFolderToken?: string
  driveDeleteStatus?: 'deleted' | 'submitted' | 'mock'
  driveDeleteTaskId?: string
  cleared: {
    tasks: number
    deliveries: number
    fileIndexes: number
  }
}

export async function archiveOrDeleteProject(id: string): Promise<ProjectDeleteResult | null> {
  const project = await getProject(id)
  if (!project) return null

  const [currentTasks, currentChannels] = await Promise.all([listTasks(), listProjectChatChannels(id)])
  const projectTasks = collectProjectTaskTree(currentTasks, id)
  if (project.status !== 'archived' || projectNeedsArchiveCleanup(project, projectTasks, currentChannels)) {
    return archiveProjectRuntime(id, project, { allTasks: currentTasks, channels: currentChannels })
  }

  const [allTasks, allDeliveries, allOkrs, allServerFiles] = await Promise.all([
    listTasks(),
    provider().listDeliveries(),
    listOkrs(),
    listServerFiles(),
  ])
  const tasksToDelete = collectProjectTaskTree(allTasks, id)
  const taskIds = new Set(tasksToDelete.map((task) => task.id))
  const deliveries = allDeliveries.filter((delivery) => taskIds.has(delivery.taskId))
  const serverFiles = allServerFiles.filter((file) => taskIds.has(file.taskId))
  const okrs = allOkrs.filter((okr) => okr.projectId === id)
  const chat = await dissolveChatForProject(project)
  const chatChannels = await dissolveChatChannelsForProject(project)

  await deleteCalendarEventsForTasks(tasksToDelete)
  const deletedDeliveries = await deleteDeliveriesById(deliveries.map((delivery) => delivery.id))
  await deleteServerFilesById(serverFiles.map((file) => file.fileId))
  const deletedTasks = await deleteTasksById(orderTasksForDeletion(tasksToDelete).map((task) => task.id))
  const deletedOkrs = await deleteOkrsById(okrs.map((okr) => okr.id))

  const projectDeleted = await provider().deleteProject(id)
  await reconcileMemberRoles()
  return {
    action: 'deleted',
    deleted: {
      projects: projectDeleted ? 1 : 0,
      tasks: deletedTasks,
      deliveries: deletedDeliveries,
      okrs: deletedOkrs,
    },
    chat,
    chatChannels,
  }
}

export async function purgeProjectDriveFiles(id: string): Promise<ProjectDrivePurgeResult | null> {
  const project = await getProject(id)
  if (!project) return null
  if (!project.driveFolderToken) throw new Error('当前项目没有绑定飞书云盘项目文件夹')

  const [allTasks, allDeliveries, allServerFiles] = await Promise.all([
    listTasks(),
    provider().listDeliveries(),
    listServerFiles(),
  ])
  const projectTasks = collectProjectTaskTree(allTasks, id)
  const taskIds = new Set(projectTasks.map((task) => task.id))
  const deliveries = allDeliveries.filter((delivery) => taskIds.has(delivery.taskId))
  const serverFiles = allServerFiles.filter((file) => file.projectId === id || taskIds.has(file.taskId))
  const driveDelete = await deleteDriveNode(project.driveFolderToken, 'folder')

  const clearedTasks = projectTasks.map((task) => ({
    ...task,
    driveFolderToken: undefined,
    driveFolderUrl: undefined,
    resourceFolderToken: undefined,
    resourceFolderUrl: undefined,
    deliveryFolderToken: undefined,
    deliveryFolderUrl: undefined,
    subtasksFolderToken: undefined,
    subtasksFolderUrl: undefined,
    storagePath: undefined,
    storageStatus: 'none' as const,
    storageError: '飞书云盘文件已由管理员彻底删除',
    permissionStatus: 'pending' as const,
    permissionError: undefined,
    lastPermissionSyncedAt: undefined,
    deliveries: [],
  }))

  await updateTasksById(clearedTasks)
  const deletedDeliveries = await deleteDeliveriesById(deliveries.map((delivery) => delivery.id))
  const deletedServerFiles = await deleteServerFilesById(serverFiles.map((file) => file.fileId))
  await provider().updateProject(id, {
    driveFolderToken: undefined,
    driveFolderUrl: undefined,
    resourceFolderToken: undefined,
    resourceFolderUrl: undefined,
    membersFolderToken: undefined,
    membersFolderUrl: undefined,
    taskTreeFolderToken: undefined,
    taskTreeFolderUrl: undefined,
    storagePath: undefined,
    storageStatus: 'none',
    storageError: '飞书云盘文件已由管理员彻底删除',
    permissionStatus: 'pending',
    permissionError: undefined,
    lastPermissionSyncedAt: undefined,
  })

  return {
    projectId: project.id,
    projectName: project.name,
    driveFolderToken: project.driveFolderToken,
    driveDeleteStatus: driveDelete.status,
    driveDeleteTaskId: driveDelete.taskId,
    cleared: {
      tasks: clearedTasks.length,
      deliveries: deletedDeliveries,
      fileIndexes: deletedServerFiles,
    },
  }
}

function projectNeedsArchiveCleanup(project: Project, projectTasks: Task[], channels: ProjectChatChannel[]): boolean {
  if (projectTasks.some((task) => task.status !== 'archived')) return true
  if (project.chatId && project.chatStatus !== 'dissolved') return true
  return channels.some((channel) => channel.chatId && channel.status !== 'dissolved')
}

async function archiveProjectRuntime(
  id: string,
  projectInput?: Project,
  cached?: { allTasks?: Task[]; channels?: ProjectChatChannel[] },
): Promise<Extract<ProjectDeleteResult, { action: 'archived' }>> {
  const project = projectInput ?? (await getProject(id))
  if (!project) throw new Error('Project not found')

  const [allTasks, channels] = await Promise.all([
    cached?.allTasks ? Promise.resolve(cached.allTasks) : listTasks(),
    cached?.channels ? Promise.resolve(cached.channels) : listProjectChatChannels(id),
  ])
  const projectTasks = collectProjectTaskTree(allTasks, id)
  const archivedTasks = await archiveProjectTasks(projectTasks)
  const chat = await dissolveChatForProject(project, 'archived')
  const chatChannels = await dissolveChatChannelsForProject(project, {
    reason: 'archived',
    deleteRecords: false,
    channels,
  })

  const chatUpdate: Partial<Project> =
    chat.action === 'dissolved'
      ? { chatStatus: 'dissolved', chatError: undefined }
      : chat.action === 'error'
        ? { chatStatus: 'error', chatError: chat.error }
        : project.chatId
          ? {}
          : { chatStatus: 'none', chatError: undefined }
  const updated = await provider().updateProject(id, {
    status: 'archived',
    ...chatUpdate,
  })
  await reconcileMemberRoles()
  await logAgentEvent({
    eventType: 'project_archived',
    businessType: 'project',
    businessId: id,
    chatId: project.chatId,
    status: chat.action === 'error' || chatChannels.errors > 0 ? 'error' : 'success',
    errorMessage: chat.action === 'error' ? chat.error : chatChannels.errors > 0 ? 'Some project chats failed to dissolve' : undefined,
  })

  return {
    action: 'archived',
    project: normalizeProject(updated ?? { ...project, status: 'archived', ...chatUpdate }),
    archived: { tasks: archivedTasks },
    chat,
    chatChannels,
  }
}

async function archiveProjectTasks(projectTasks: Task[]): Promise<number> {
  const tasksToArchive = projectTasks.filter((task) => task.status !== 'archived')
  if (!tasksToArchive.length) return 0

  await deleteCalendarEventsForTasks(tasksToArchive)
  const archivedTasks = tasksToArchive.map((task) =>
    normalizeTask({
      ...task,
      status: 'archived',
      confirmationStatus: task.confirmationStatus === 'waiting' ? 'rejected' : task.confirmationStatus,
      ...clearCalendarFields(),
    }),
  )
  const resourceProvider = provider()
  if (resourceProvider.updateTasks) {
    await resourceProvider.updateTasks(archivedTasks)
  } else {
    for (const task of archivedTasks) await resourceProvider.updateTask(task.id, task)
  }
  return archivedTasks.length
}

async function deleteDeliveriesById(ids: string[]): Promise<number> {
  const resourceProvider = provider()
  if (resourceProvider.deleteDeliveries) return resourceProvider.deleteDeliveries(ids)

  let deleted = 0
  for (const id of ids) {
    if (await resourceProvider.deleteDelivery(id)) deleted += 1
  }
  return deleted
}

async function deleteServerFilesById(fileIds: string[]): Promise<number> {
  const resourceProvider = provider()
  if (resourceProvider.deleteServerFiles) return resourceProvider.deleteServerFiles(fileIds)

  let deleted = 0
  for (const fileId of fileIds) {
    if (await resourceProvider.deleteServerFile(fileId)) deleted += 1
  }
  return deleted
}

async function updateTasksById(tasks: Task[]): Promise<number> {
  if (!tasks.length) return 0
  const resourceProvider = provider()
  if (resourceProvider.updateTasks) {
    await resourceProvider.updateTasks(tasks)
    return tasks.length
  }

  let updated = 0
  for (const task of tasks) {
    if (await resourceProvider.updateTask(task.id, task)) updated += 1
  }
  return updated
}

async function deleteTasksById(ids: string[]): Promise<number> {
  const resourceProvider = provider()
  if (resourceProvider.deleteTasks) return resourceProvider.deleteTasks(ids)

  let deleted = 0
  for (const id of ids) {
    if (await resourceProvider.deleteTask(id)) deleted += 1
  }
  return deleted
}

async function deleteOkrsById(ids: string[]): Promise<number> {
  const resourceProvider = provider()
  if (resourceProvider.deleteOkrs) return resourceProvider.deleteOkrs(ids)

  let deleted = 0
  for (const id of ids) {
    if (await resourceProvider.deleteOkr(id)) deleted += 1
  }
  return deleted
}

async function dissolveChatChannelsForProject(
  project: Project,
  options: {
    reason?: 'archived' | 'deleted'
    deleteRecords?: boolean
    channels?: ProjectChatChannel[]
  } = {},
): Promise<{ dissolved: number; errors: number; updated: number; deleted: number }> {
  const channels = options.channels ?? (await listProjectChatChannels(project.id))
  const reason = options.reason ?? 'deleted'
  const deleteRecords = options.deleteRecords ?? true
  let dissolved = 0
  let errors = 0
  let updated = 0
  let deleted = 0

  for (const channel of channels) {
    if (
      channel.chatId &&
      channel.chatId !== project.chatId &&
      channel.status !== 'dissolved' &&
      process.env.FEISHU_ENABLE_CHAT_AUTOMATION === 'true'
    ) {
      try {
        await sendBotTextMessage(
          'chat_id',
          channel.chatId,
          reason === 'archived'
            ? `项目「${project.name}」已在 Sugarman 项目管理中归档，本群即将自动解散。历史资料和交付物仍保留在系统中。`
            : `项目「${project.name}」已在 Sugarman 项目管理中彻底删除，本群即将自动解散。`,
        ).catch(() => undefined)
        await dissolveProjectChat(channel.chatId)
        dissolved += 1
        await logAgentEvent({
          eventType: 'project_chat_channel_dissolved',
          businessType: 'chat',
          businessId: channel.id,
          chatId: channel.chatId,
          status: 'success',
        })
      } catch (err) {
        errors += 1
        await logAgentEvent({
          eventType: 'project_chat_channel_error',
          businessType: 'chat',
          businessId: channel.id,
          chatId: channel.chatId,
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Failed to dissolve project chat channel',
        })
      }
    }
    if (deleteRecords) {
      if (await provider().deleteProjectChatChannel(channel.id)) deleted += 1
    } else {
      await provider().upsertProjectChatChannel({
        ...channel,
        status: channel.chatId ? 'dissolved' : channel.status,
        chatError: undefined,
        updatedAt: new Date().toISOString(),
      })
      updated += 1
    }
  }

  return { dissolved, errors, updated, deleted }
}

function orderTasksForDeletion(tasksToDelete: Task[]): Task[] {
  const taskById = new Map(tasksToDelete.map((task) => [task.id, task]))
  const depthCache = new Map<string, number>()

  const depthOf = (task: Task): number => {
    const cached = depthCache.get(task.id)
    if (cached !== undefined) return cached
    const parentDepth = task.parentTaskId && taskById.has(task.parentTaskId) ? depthOf(taskById.get(task.parentTaskId)!) : 0
    const depth = parentDepth + 1
    depthCache.set(task.id, depth)
    return depth
  }

  return [...tasksToDelete].sort((left, right) => depthOf(right) - depthOf(left))
}

function collectProjectTaskTree(allTasks: Task[], projectId: string): Task[] {
  const taskByParentId = new Map<string, Task[]>()
  for (const task of allTasks) {
    if (!task.parentTaskId) continue
    const children = taskByParentId.get(task.parentTaskId) ?? []
    children.push(task)
    taskByParentId.set(task.parentTaskId, children)
  }

  const collected = new Map<string, Task>()
  const queue = allTasks.filter((task) => task.projectId === projectId)

  while (queue.length) {
    const task = queue.shift()!
    if (collected.has(task.id)) continue
    collected.set(task.id, task)
    queue.push(...(taskByParentId.get(task.id) ?? []))
  }

  return [...collected.values()]
}

function orderTasksForStorage(tasksToEnsure: Task[]): Task[] {
  const taskById = new Map(tasksToEnsure.map((task) => [task.id, task]))
  const depthCache = new Map<string, number>()

  const depthOf = (task: Task): number => {
    const cached = depthCache.get(task.id)
    if (cached !== undefined) return cached
    const parent = task.parentTaskId ? taskById.get(task.parentTaskId) : undefined
    const depth = parent ? depthOf(parent) + 1 : 0
    depthCache.set(task.id, depth)
    return depth
  }

  return [...tasksToEnsure].sort((left, right) => {
    const depthDelta = depthOf(left) - depthOf(right)
    if (depthDelta !== 0) return depthDelta
    const sortDelta = (left.sortOrder ?? 0) - (right.sortOrder ?? 0)
    if (sortDelta !== 0) return sortDelta
    return left.title.localeCompare(right.title, 'zh-Hans-CN')
  })
}

export async function ensureProjectStorageForProject(project: Project): Promise<Project> {
  return ensureProjectStorage(project, {
    updateProject: (id, updates) => provider().updateProject(id, updates),
  })
}

export async function ensureProjectMemberFoldersForProject(project: Project): Promise<Project> {
  return ensureProjectMemberFolders(project, await listMembers(), {
    updateProject: (id, updates) => provider().updateProject(id, updates),
  })
}

export async function ensureTaskStorageForTask(task: Task, project?: Project): Promise<Task> {
  const resolvedProject = project ?? (await getProject(task.projectId))
  if (!resolvedProject) return task
  const [members, allTasks] = await Promise.all([listMembers(), listTasks()])
  return ensureTaskStorage(task, {
    project: resolvedProject,
    members,
    allTasks,
    updateProject: (id, updates) => provider().updateProject(id, updates),
    updateTask: (id, updates) => provider().updateTask(id, updates),
  })
}

export async function ensureProjectTaskStorageForProject(
  project: Project,
): Promise<{ ensured: number; errors: Array<{ taskId: string; title: string; error: string }> }> {
  const [members, allTasks] = await Promise.all([listMembers(), listTasks()])
  const projectTasks = orderTasksForStorage(
    allTasks.filter((task) => task.projectId === project.id && task.status !== 'archived'),
  )
  let ensured = 0
  const errors: Array<{ taskId: string; title: string; error: string }> = []

  for (const task of projectTasks) {
    try {
      await ensureTaskStorage(task, {
        project,
        members,
        allTasks,
        updateProject: (id, updates) => provider().updateProject(id, updates),
        updateTask: (id, updates) => provider().updateTask(id, updates),
      })
      ensured += 1
    } catch (err) {
      errors.push({
        taskId: task.id,
        title: task.title,
        error: err instanceof Error ? err.message : 'Task Drive storage repair failed',
      })
    }
  }

  return { ensured, errors }
}

async function ensureProjectChat(project: Project): Promise<Project> {
  if (project.status === 'archived') return project
  if (process.env.FEISHU_ENABLE_CHAT_AUTOMATION !== 'true') return project

  try {
    const members = await listMembers()
    const memberIds = normalizeTeamMemberIds(project.ownerId, project.teamMemberIds)
    const openIds = openIdsForMembers(members, memberIds)

    if (project.chatId) {
      await updateProjectChatInfo(project.chatId, {
        name: projectChatName(project),
        description: `Sugarman 项目协作群：${project.name}`,
      })
      await addProjectChatMembers(project.chatId, openIds)
      const updated = await provider().updateProject(project.id, {
        chatStatus: 'active',
        chatError: undefined,
      })
      await logAgentEvent({
        eventType: 'project_chat_synced',
        businessType: 'project',
        businessId: project.id,
        chatId: project.chatId,
        status: 'success',
      })
      return updated ? normalizeProject(updated) : { ...project, chatStatus: 'active', chatError: undefined }
    }

    const chat = await createProjectChat(projectChatName(project), openIds)
    const updated = await provider().updateProject(project.id, {
      chatId: chat.chat_id,
      chatStatus: 'active',
      chatError: undefined,
    })
    await logAgentEvent({
      eventType: 'project_chat_created',
      businessType: 'project',
      businessId: project.id,
      chatId: chat.chat_id,
      status: 'success',
    })
    return updated ? normalizeProject(updated) : { ...project, chatId: chat.chat_id, chatStatus: 'active' }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Project chat automation failed'
    await provider().updateProject(project.id, { chatStatus: 'error', chatError: message })
    await logAgentEvent({
      eventType: 'project_chat_error',
      businessType: 'project',
      businessId: project.id,
      chatId: project.chatId,
      status: 'error',
      errorMessage: message,
    })
    return { ...project, chatStatus: 'error', chatError: message }
  }
}

async function dissolveChatForProject(
  project: Project,
  reason: 'archived' | 'deleted' = 'deleted',
): Promise<{ action: 'none' | 'dissolved' | 'error'; chatId?: string; error?: string }> {
  if (project.chatStatus === 'dissolved') return { action: 'none', chatId: project.chatId }
  if (!project.chatId || process.env.FEISHU_ENABLE_CHAT_AUTOMATION !== 'true') {
    return { action: 'none' }
  }

  try {
    await sendBotTextMessage(
      'chat_id',
      project.chatId,
      reason === 'archived'
        ? `项目「${project.name}」已在 Sugarman 项目管理中归档，本群即将自动解散。历史资料和交付物仍保留在系统中。`
        : `项目「${project.name}」已在 Sugarman 项目管理中彻底删除，本群即将自动解散。`,
    ).catch(() => undefined)
    await dissolveProjectChat(project.chatId)
    await logAgentEvent({
      eventType: 'project_chat_dissolved',
      businessType: 'project',
      businessId: project.id,
      chatId: project.chatId,
      status: 'success',
    })
    return { action: 'dissolved', chatId: project.chatId }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to dissolve project chat'
    await logAgentEvent({
      eventType: 'project_chat_error',
      businessType: 'project',
      businessId: project.id,
      chatId: project.chatId,
      status: 'error',
      errorMessage: message,
    })
    return { action: 'error', chatId: project.chatId, error: message }
  }
}

function openIdsForMembers(members: Member[], memberIds: string[]): string[] {
  return [
    ...new Set(
      memberIds.flatMap((memberId) => {
        const openId = members.find((member) => member.id === memberId)?.openId
        return openId ? [openId] : []
      }),
    ),
  ]
}

function projectChatChannelName(
  project: Pick<Project, 'code' | 'name' | 'chatId'>,
  channel: Pick<ProjectChatChannel, 'name' | 'category' | 'chatId'>,
): string {
  if (channel.category === 'general' && project.chatId && channel.chatId === project.chatId) {
    return projectChatName(project)
  }
  return `[${project.code}] ${project.name}-${channel.name}`.slice(0, 60)
}

function normalizeProjectChatChannel(channel: ProjectChatChannel): ProjectChatChannel {
  return {
    ...channel,
    manualMemberIds: [...new Set(channel.manualMemberIds ?? [])],
    linkedTaskNodeIds: [...new Set(channel.linkedTaskNodeIds ?? [])],
    syncMode: channel.syncMode ?? 'auto',
    status: channel.status ?? (channel.chatId ? 'active' : 'none'),
  }
}

export async function listProjectChatChannels(projectId?: string): Promise<ProjectChatChannel[]> {
  const channels = (await provider().listProjectChatChannels()).map(normalizeProjectChatChannel)
  return projectId ? channels.filter((channel) => channel.projectId === projectId) : channels
}

function taskIdsUnderLinkedNodes(linkedTaskNodeIds: string[], tasks: Task[]): Set<string> {
  const taskIds = new Set<string>()
  for (const taskId of linkedTaskNodeIds) {
    taskIds.add(taskId)
    for (const child of collectTaskDescendants(taskId, tasks)) taskIds.add(child.id)
  }
  return taskIds
}

function memberIdsForChannel(project: Project, channel: ProjectChatChannel, tasks: Task[]): string[] {
  const ids = new Set([project.ownerId, ...(channel.manualMemberIds ?? [])])
  if (channel.category === 'general') {
    for (const memberId of normalizeTeamMemberIds(project.ownerId, project.teamMemberIds)) ids.add(memberId)
  }
  if (channel.syncMode === 'auto') {
    const linkedTaskIds = taskIdsUnderLinkedNodes(channel.linkedTaskNodeIds, tasks)
    for (const task of tasks) {
      if (!linkedTaskIds.has(task.id)) continue
      ids.add(task.assigneeId)
      for (const collaboratorId of taskCollaboratorIds(task)) ids.add(collaboratorId)
    }
  }
  return [...ids].filter(Boolean)
}

export async function syncProjectChatChannel(projectId: string, channelId: string): Promise<ProjectChatChannel | null> {
  const [project, channels, tasks, members] = await Promise.all([
    getProject(projectId),
    listProjectChatChannels(projectId),
    listTasks(),
    listMembers(),
  ])
  if (!project) return null
  const channel = channels.find((item) => item.id === channelId)
  if (!channel) return null

  if (process.env.FEISHU_ENABLE_CHAT_AUTOMATION !== 'true') {
    return provider().upsertProjectChatChannel({
      ...channel,
      status: channel.chatId ? 'active' : 'none',
      updatedAt: new Date().toISOString(),
    })
  }

  try {
    const memberIds = memberIdsForChannel(project, channel, tasks.filter((task) => task.projectId === project.id))
    const openIds = openIdsForMembers(members, memberIds)
    const name = projectChatChannelName(project, channel)
    const chat = channel.chatId
      ? await updateProjectChatInfo(channel.chatId, {
          name,
          description: channel.purpose ?? `Sugarman 项目协作群：${project.name}`,
        }).then(() => ({ chat_id: channel.chatId! }))
      : await createProjectChat(name, openIds)

    if (channel.chatId) await addProjectChatMembers(channel.chatId, openIds)
    const updated = await provider().upsertProjectChatChannel({
      ...channel,
      chatId: chat.chat_id,
      status: 'active',
      chatError: undefined,
      updatedAt: new Date().toISOString(),
    })
    await logAgentEvent({
      eventType: channel.chatId ? 'project_chat_channel_synced' : 'project_chat_channel_created',
      businessType: 'chat',
      businessId: channel.id,
      chatId: chat.chat_id,
      status: 'success',
    })
    return updated
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Project chat channel sync failed'
    const updated = await provider().upsertProjectChatChannel({
      ...channel,
      status: 'error',
      chatError: message,
      updatedAt: new Date().toISOString(),
    })
    await logAgentEvent({
      eventType: 'project_chat_channel_error',
      businessType: 'chat',
      businessId: channel.id,
      chatId: channel.chatId,
      status: 'error',
      errorMessage: message,
    })
    return updated
  }
}

export async function createProjectChatChannel(
  projectId: string,
  input: Partial<ProjectChatChannel>,
): Promise<ProjectChatChannel | null> {
  const project = await getProject(projectId)
  if (!project) return null
  const now = new Date().toISOString()
  const channel: ProjectChatChannel = {
    id: input.id ?? newEntityId('pc'),
    projectId,
    name: input.name?.trim() || '项目群',
    purpose: input.purpose?.trim(),
    category: input.category ?? 'custom',
    manualMemberIds: [...new Set([project.ownerId, ...(input.manualMemberIds ?? [])])],
    linkedTaskNodeIds: [...new Set(input.linkedTaskNodeIds ?? [])],
    chatId: input.chatId,
    syncMode: input.syncMode ?? 'auto',
    status: input.status ?? 'none',
    chatError: input.chatError,
    createdAt: now,
    updatedAt: now,
  }
  return provider().upsertProjectChatChannel(channel)
}

export async function updateProjectChatChannel(
  projectId: string,
  channelId: string,
  updates: Partial<ProjectChatChannel>,
): Promise<ProjectChatChannel | null> {
  const channel = (await listProjectChatChannels(projectId)).find((item) => item.id === channelId)
  if (!channel) return null
  return provider().upsertProjectChatChannel(
    normalizeProjectChatChannel({
      ...channel,
      ...updates,
      id: channel.id,
      projectId,
      updatedAt: new Date().toISOString(),
    }),
  )
}

export async function deleteProjectChatChannel(projectId: string, channelId: string): Promise<boolean> {
  const channel = (await listProjectChatChannels(projectId)).find((item) => item.id === channelId)
  if (!channel) return false
  if (channel.chatId && process.env.FEISHU_ENABLE_CHAT_AUTOMATION === 'true') {
    await dissolveProjectChat(channel.chatId).catch((err) => {
      console.error('[project-chat-channel] dissolve failed:', err instanceof Error ? err.message : err)
    })
  }
  return provider().deleteProjectChatChannel(channel.id)
}

async function ensureProjectChatChannels(
  project: Project,
  options: { sync?: boolean } = {},
): Promise<ProjectChatChannel[]> {
  let channels = await listProjectChatChannels(project.id)
  if (project.status === 'archived') return channels
  const shouldSync = options.sync ?? true
  if (!channels.length && project.projectType === 'film') return createDefaultFilmChatChannels(project, { sync: shouldSync })
  channels = await ensureProjectGeneralChatChannel(project, channels)
  if (project.projectType === 'film') channels = await ensureFilmChatChannelPhaseLinks(project, channels)
  if (shouldSync && process.env.FEISHU_ENABLE_CHAT_AUTOMATION === 'true') {
    await Promise.all(channels.filter((channel) => channel.syncMode === 'auto').map((channel) => syncProjectChatChannel(project.id, channel.id)))
  }
  return listProjectChatChannels(project.id)
}

async function ensureProjectGeneralChatChannel(
  project: Project,
  channels: ProjectChatChannel[],
): Promise<ProjectChatChannel[]> {
  if (!project.chatId) return channels

  const now = new Date().toISOString()
  const existing =
    channels.find((channel) => channel.chatId === project.chatId) ??
    channels.find((channel) => channel.id === `${project.id}-chat-general`) ??
    channels.find((channel) => channel.category === 'general')
  const channel = normalizeProjectChatChannel({
    id: existing?.id ?? `${project.id}-chat-general`,
    projectId: project.id,
    name: existing?.name ?? '项目总群',
    purpose: existing?.purpose ?? '项目总体进度、跨部门事项和关键风险同步',
    category: 'general',
    manualMemberIds: normalizeTeamMemberIds(project.ownerId, [
      ...(project.teamMemberIds ?? []),
      ...(existing?.manualMemberIds ?? []),
    ]),
    linkedTaskNodeIds: existing?.linkedTaskNodeIds ?? [],
    chatId: project.chatId,
    syncMode: existing?.syncMode ?? 'auto',
    status:
      project.chatStatus === 'error'
        ? 'error'
        : project.chatStatus === 'dissolved'
          ? 'dissolved'
          : 'active',
    chatError: project.chatStatus === 'error' ? project.chatError : existing?.chatError,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  })

  await provider().upsertProjectChatChannel(channel)
  return listProjectChatChannels(project.id)
}

async function ensureFilmChatChannelPhaseLinks(
  project: Project,
  channels: ProjectChatChannel[],
): Promise<ProjectChatChannel[]> {
  const tasks = (await listTasks()).filter((task) => task.projectId === project.id)
  const phaseIdsByIndex = filmProjectTemplate.map((_, index) => {
    const phaseTemplateId = `${FILM_PROJECT_TEMPLATE_ID}:phase:${index + 1}`
    return tasks.find((task) => task.templateNodeId === phaseTemplateId)?.id
  })

  let updated = false
  for (const template of filmChatChannelTemplates) {
    const channel = channels.find((item) => item.id === `${project.id}-chat-${template.key}`)
    if (!channel || channel.syncMode !== 'auto') continue
    const linkedTaskNodeIds = [
      ...new Set([
        ...(channel.linkedTaskNodeIds ?? []),
        ...template.stageIndexes.flatMap((index) => (phaseIdsByIndex[index] ? [phaseIdsByIndex[index]!] : [])),
      ]),
    ]
    if (linkedTaskNodeIds.length === (channel.linkedTaskNodeIds ?? []).length) continue
    await provider().upsertProjectChatChannel({ ...channel, linkedTaskNodeIds, updatedAt: new Date().toISOString() })
    updated = true
  }

  return updated ? listProjectChatChannels(project.id) : channels
}

async function createDefaultFilmChatChannels(
  project: Project,
  options: { sync?: boolean } = {},
): Promise<ProjectChatChannel[]> {
  const tasks = (await listTasks()).filter((task) => task.projectId === project.id)
  const phaseIdsByIndex = filmProjectTemplate.map((_, index) => {
    const phaseTemplateId = `${FILM_PROJECT_TEMPLATE_ID}:phase:${index + 1}`
    return tasks.find((task) => task.templateNodeId === phaseTemplateId)?.id
  })
  const now = new Date().toISOString()
  const channels = filmChatChannelTemplates.map((template): ProjectChatChannel => ({
    id: `${project.id}-chat-${template.key}`,
    projectId: project.id,
    name: template.name,
    purpose: template.purpose,
    category: template.category as ProjectChatCategory,
    manualMemberIds: normalizeTeamMemberIds(project.ownerId, project.teamMemberIds),
    linkedTaskNodeIds: template.stageIndexes.flatMap((index) => (phaseIdsByIndex[index] ? [phaseIdsByIndex[index]!] : [])),
    syncMode: 'auto',
    status: template.key === 'general' && project.chatId ? 'active' : 'none',
    chatId: template.key === 'general' ? project.chatId : undefined,
    createdAt: now,
    updatedAt: now,
  }))
  for (const channel of channels) await provider().upsertProjectChatChannel(channel)
  if ((options.sync ?? true) && process.env.FEISHU_ENABLE_CHAT_AUTOMATION === 'true') {
    for (const channel of channels) await syncProjectChatChannel(project.id, channel.id)
  }
  return listProjectChatChannels(project.id)
}

function dateValue(value?: string): number {
  const time = value ? new Date(`${value}T00:00:00+08:00`).valueOf() : Number.NaN
  return Number.isFinite(time) ? time : Number.NaN
}

function addDays(value: string, days: number): string {
  const start = dateValue(value)
  const date = Number.isFinite(start) ? new Date(start) : new Date()
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

function spanDays(project: Pick<Project, 'startDate' | 'endDate'>): number {
  const start = dateValue(project.startDate)
  const end = dateValue(project.endDate)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 180
  return Math.max(30, Math.round((end - start) / (24 * 60 * 60 * 1000)))
}

function dueDateForTemplateNode(project: Project, phaseIndex: number, workstreamIndex = 0, taskIndex = 0): string {
  const phaseSpan = Math.max(7, Math.floor(spanDays(project) / filmProjectTemplate.length))
  const offset = phaseIndex * phaseSpan + workstreamIndex * 4 + taskIndex
  return addDays(project.startDate, Math.min(offset, spanDays(project)))
}

function nodeChatChannelId(projectId: string, _phaseIndex: number): string {
  return `${projectId}-chat-general`
}

function templateResourceRequirement(input: { title: string; nodeType: TaskNodeType }): string | undefined {
  if (input.nodeType !== 'task' && input.nodeType !== 'subtask') return undefined
  return `使用项目文件区中与「${input.title}」相关的剧本、预算、合同、影像素材或参考文件；如资料缺失，由项目负责人补充到任务资料。`
}

function templateDeliveryRequirement(input: { title: string; nodeType: TaskNodeType }): string | undefined {
  if (input.nodeType !== 'task' && input.nodeType !== 'subtask') return undefined
  return `以 PDF、Markdown、Word、Excel、PPT 或压缩包提交「${input.title}」交付物，并在交付说明中标注版本、日期和待确认事项。`
}

function templateTask(
  project: Project,
  input: {
    id: string
    title: string
    parentTaskId?: string
    nodeType: TaskNodeType
    sortOrder: number
    templateNodeId: string
    phaseIndex: number
    workstreamIndex?: number
    taskIndex?: number
  },
): Task {
  return {
    id: input.id,
    projectId: project.id,
    parentTaskId: input.parentTaskId,
    nodeType: input.nodeType,
    sortOrder: input.sortOrder,
    templateNodeId: input.templateNodeId,
    activationStatus: 'draft',
    taskType: 'task',
    chatChannelId: nodeChatChannelId(project.id, input.phaseIndex),
    title: input.title,
    assigneeId: project.ownerId,
    collaboratorIds: [],
    status: 'todo',
    progress: 0,
    startDate: dueDateForTemplateNode(project, input.phaseIndex, input.workstreamIndex, input.taskIndex),
    dueDate: dueDateForTemplateNode(project, input.phaseIndex, input.workstreamIndex, (input.taskIndex ?? 0) + 3),
    resourceRequirement: templateResourceRequirement(input),
    deliveryRequirement: templateDeliveryRequirement(input),
    calendarStatus: 'none',
    deliveries: [],
  }
}

type FilmTemplateInstantiationOptions = {
  phasesOnly?: boolean
  phaseIndexes?: number[]
}

function filmTemplatePhaseTaskId(projectId: string, phaseIndex: number): string {
  return `${projectId}-phase-${phaseIndex + 1}`
}

async function instantiateFilmProjectTemplate(
  project: Project,
  options: FilmTemplateInstantiationOptions = {},
): Promise<Task[]> {
  const existing = (await listTasks()).filter((task) => task.projectId === project.id)
  const existingIds = new Set(existing.map((task) => task.id))
  const phaseIndexFilter = options.phaseIndexes?.length ? new Set(options.phaseIndexes) : undefined

  const tasks: Task[] = []
  filmProjectTemplate.forEach((phase, phaseIndex) => {
    if (phaseIndexFilter && !phaseIndexFilter.has(phaseIndex)) return

    const phaseId = filmTemplatePhaseTaskId(project.id, phaseIndex)
    const phaseTemplateId = `${FILM_PROJECT_TEMPLATE_ID}:phase:${phaseIndex + 1}`
    tasks.push(
      templateTask(project, {
        id: phaseId,
        title: phase.title,
        nodeType: 'phase',
        sortOrder: (phaseIndex + 1) * 1000,
        templateNodeId: phaseTemplateId,
        phaseIndex,
      }),
    )

    if (options.phasesOnly) return

    phase.workstreams.forEach((workstream, workstreamIndex) => {
      const workstreamId = `${phaseId}-ws-${workstreamIndex + 1}`
      const workstreamTemplateId = `${phaseTemplateId}:workstream:${workstreamIndex + 1}`
      tasks.push(
        templateTask(project, {
          id: workstreamId,
          title: workstream.title,
          parentTaskId: phaseId,
          nodeType: 'workstream',
          sortOrder: (phaseIndex + 1) * 1000 + (workstreamIndex + 1) * 100,
          templateNodeId: workstreamTemplateId,
          phaseIndex,
          workstreamIndex,
        }),
      )

      workstream.tasks.forEach((title, taskIndex) => {
        tasks.push(
          templateTask(project, {
            id: `${workstreamId}-task-${taskIndex + 1}`,
            title,
            parentTaskId: workstreamId,
            nodeType: 'task',
            sortOrder: (phaseIndex + 1) * 1000 + (workstreamIndex + 1) * 100 + taskIndex + 1,
            templateNodeId: `${workstreamTemplateId}:task:${taskIndex + 1}`,
            phaseIndex,
            workstreamIndex,
            taskIndex,
          }),
        )
      })
    })
  })

  const missingTasks = tasks.filter((task) => !existingIds.has(task.id))
  if (!missingTasks.length) return existing.filter((task) => tasks.some((item) => item.id === task.id))

  const dataProvider = provider()
  if (dataProvider.createTasks) await dataProvider.createTasks(missingTasks)
  else for (const task of missingTasks) await dataProvider.createTask(task)
  return missingTasks
}

export async function initializeFilmProjectRuntime(project: Project): Promise<Project> {
  const stored = await ensureProjectMemberFoldersForProject(await ensureProjectStorageForProject(project))
  await ensureProjectTaskStorageForProject(stored)
  const chatted = await ensureProjectChat(stored)
  await ensureProjectChatChannels(chatted)
  await logAgentEvent({
    eventType: 'film_template_initialized',
    businessType: 'project',
    businessId: project.id,
    chatId: chatted.chatId,
    status: 'success',
  })
  return chatted
}

function queueFilmProjectInitialization(project: Project): void {
  const previous = filmProjectInitializationJobs.get(project.id) ?? Promise.resolve()
  const job = previous
    .catch(() => undefined)
    .then(async () => {
      const latestProject = (await getProject(project.id)) ?? project
      await initializeFilmProjectRuntime(latestProject)
    })
    .then(() => undefined)
    .catch(async (err) => {
      const message = err instanceof Error ? err.message : 'Film project initialization failed'
      console.error('[film-project-initialization]', project.id, message)
      await logAgentEvent({
        eventType: 'film_template_initialization_error',
        businessType: 'project',
        businessId: project.id,
        chatId: project.chatId,
        status: 'error',
        errorMessage: message,
      })
    })
    .finally(() => {
      filmProjectInitializationJobs.delete(project.id)
    })

  filmProjectInitializationJobs.set(project.id, job)
}

export async function instantiateFilmProjectTemplatePhase(
  projectId: string,
  phaseNumber: number,
): Promise<Task[] | null> {
  const project = await getProject(projectId)
  if (!project || project.projectType !== 'film') return null
  if (!Number.isInteger(phaseNumber) || phaseNumber < 1 || phaseNumber > filmProjectTemplate.length) {
    throw new Error(`phaseNumber must be between 1 and ${filmProjectTemplate.length}`)
  }

  const phaseIndex = phaseNumber - 1
  const tasks = await instantiateFilmProjectTemplate(project, { phaseIndexes: [phaseIndex] })
  await initializeFilmProjectRuntime(project)
  const taskIds = new Set(tasks.map((task) => task.id))
  return (await listTasks()).filter((task) => taskIds.has(task.id))
}

type CreateProjectInput = Partial<Project> & {
  templatePhaseNumbers?: number[]
  initialTemplatePhaseNumbers?: number[]
}

function normalizeFilmTemplatePhaseNumbers(input?: number[]): number[] {
  const numbers = (input?.length ? input : [1])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= filmProjectTemplate.length)
  return [...new Set(numbers.length ? numbers : [1])]
}

export async function createProject(body: CreateProjectInput): Promise<Project> {
  const teamMemberIds = normalizeTeamMemberIds(body.ownerId!, body.teamMemberIds)
  const projectType = body.projectType ?? 'custom'
  const project: Project = {
    id: body.id ?? newEntityId('p'),
    code: body.code ?? `PRJ-${Date.now()}`,
    name: body.name!,
    projectType,
    templateId: projectType === 'film' ? body.templateId ?? FILM_PROJECT_TEMPLATE_ID : body.templateId,
    templateVersion: projectType === 'film' ? body.templateVersion ?? FILM_PROJECT_TEMPLATE_VERSION : body.templateVersion,
    storageLayout: body.storageLayout ?? 'node_tree',
    ownerId: body.ownerId!,
    teamMemberIds,
    chatId: body.chatId,
    chatStatus: body.chatStatus ?? 'none',
    chatError: body.chatError,
    status: body.status ?? 'active',
    startDate: body.startDate ?? new Date().toISOString().slice(0, 10),
    endDate: body.endDate ?? new Date().toISOString().slice(0, 10),
    description: body.description ?? '',
  }

  const created = await provider().createProject(project)
  await reconcileMemberRoles()
  if (created.projectType === 'film') {
    const phaseNumbers = normalizeFilmTemplatePhaseNumbers(body.initialTemplatePhaseNumbers ?? body.templatePhaseNumbers)
    await instantiateFilmProjectTemplate(created, { phaseIndexes: phaseNumbers.map((phaseNumber) => phaseNumber - 1) })
    return initializeFilmProjectRuntime(created)
  }

  const stored = await ensureProjectMemberFoldersForProject(await ensureProjectStorageForProject(created))
  const chatted = await ensureProjectChat(stored)
  await ensureProjectChatChannels(chatted)
  return chatted
}

export async function getDashboard(user?: ActorContext) {
  const [me, allTasks] = await Promise.all([user ? Promise.resolve(user) : getMe(), listOperationalTasks(user)])
  const personalTasks = allTasks.filter((task) => task.activationStatus !== 'draft' && isRelatedTask(task, me.id))
  return {
    stats: {
      total: personalTasks.length,
      done: personalTasks.filter((task) => task.status === 'done').length,
      doing: personalTasks.filter((task) => task.status === 'doing').length,
      overdue: personalTasks.filter((task) => isOverdue(task.dueDate, task.status)).length,
    },
    tasks: personalTasks,
  }
}

export function isRelatedTask(task: Pick<Task, 'assigneeId' | 'contactId' | 'collaboratorIds'>, userId: string): boolean {
  return task.assigneeId === userId || taskCollaboratorIds(task).includes(userId)
}

function isProjectManager(project: Pick<Project, 'ownerId'> | undefined, user: Pick<User, 'id' | 'role'> | undefined): boolean {
  if (!user) return true
  return user.role === 'Admin' || project?.ownerId === user.id
}

export async function listEnrichedProjects(user?: ViewerContext) {
  const [allProjects, rawTasks, members, allChannels] = await Promise.all([
    listProjects(),
    listTasks(),
    listMembers(),
    listProjectChatChannels(),
  ])
  const allTasks = await refreshMeetingRoomStatuses(rawTasks, allProjects, user)
  const visibleProjects =
    user?.role === 'Admin' || !user
      ? allProjects
      : allProjects.filter((project) => isProjectVisibleToUser(project, allTasks, user.id))
  return visibleProjects.map((project) => {
    const rawProjectTasks = collectProjectTaskTree(allTasks, project.id)
    const projectTasks = visibleProjectTasksForUser(project, rawProjectTasks, user)
    const progressTasks = projectTasks.filter((task) => task.nodeType !== 'phase' && task.nodeType !== 'workstream')
    const channels = allChannels.filter((channel) => channel.projectId === project.id)
    const avgProgress = progressTasks.length
      ? Math.round(progressTasks.reduce((sum, task) => sum + task.progress, 0) / progressTasks.length)
      : 0
    return {
      ...project,
      owner: members.find((member) => member.id === project.ownerId),
      tasks: projectTasks,
      taskCount: projectTasks.length,
      avgProgress,
      overdueCount: projectTasks.filter((task) => isOverdue(task.dueDate, task.status)).length,
      archiveCleanupPending: project.status === 'archived' && projectNeedsArchiveCleanup(project, rawProjectTasks, channels),
    }
  })
}

export async function getProjectDetail(id: string, user?: ViewerContext) {
  const [project, rawTasks, allOkrs, members, resourceIndex, serverFiles] = await Promise.all([
    getProject(id),
    listTasks(),
    listOkrs(),
    listMembers(),
    listResourceIndex(),
    listServerFiles(),
  ])
  if (!project) return null
  const allTasks = await refreshMeetingRoomStatuses(rawTasks, [project], user)
  if (user?.role !== 'Admin' && user && !isProjectVisibleToUser(project, allTasks, user.id)) return null
  const chatChannels = await ensureProjectChatChannels(project, { sync: false })
  const projectTasks =
    project.status === 'archived'
      ? []
      : visibleProjectTasksForUser(project, allTasks, user).map((task) => ({
          ...task,
          resources: resourcesForTask(task, resourceIndex, serverFiles, { viewer: user, project }),
        }))
  const progressTasks = projectTasks.filter((task) => task.nodeType !== 'phase' && task.nodeType !== 'workstream')
  return {
    ...project,
    owner: members.find((member) => member.id === project.ownerId),
    avgProgress: progressTasks.length
      ? Math.round(progressTasks.reduce((sum, task) => sum + task.progress, 0) / progressTasks.length)
      : 0,
    tasks: projectTasks,
    okrs: allOkrs.filter((okr) => okr.projectId === project.id),
    chatChannels,
  }
}

function visibleProjectTasksForUser(project: Project, tasks: Task[], user?: Pick<User, 'id' | 'role'>): Task[] {
  const activeProjectTasks = collectProjectTaskTree(tasks, project.id).filter((task) => task.status !== 'archived')
  if (isProjectManager(project, user)) return activeProjectTasks
  if (!user) return activeProjectTasks

  const taskById = new Map(activeProjectTasks.map((task) => [task.id, task]))
  const visibleIds = new Set<string>()
  const addTaskWithAncestors = (task: Task) => {
    let current: Task | undefined = task
    while (current && !visibleIds.has(current.id)) {
      visibleIds.add(current.id)
      current = current.parentTaskId ? taskById.get(current.parentTaskId) : undefined
    }
  }

  for (const task of activeProjectTasks) {
    if (isRelatedTask(task, user.id)) addTaskWithAncestors(task)
  }

  return activeProjectTasks.filter((task) => visibleIds.has(task.id))
}

export function taskCollaboratorIds(task: Pick<Task, 'contactId' | 'collaboratorIds'>): string[] {
  return [...new Set([...(task.collaboratorIds ?? []), task.contactId].filter((id): id is string => Boolean(id)))]
}

function normalizeCollaboratorIds(collaboratorIds?: string[], contactId?: string): string[] {
  return [...new Set([...(collaboratorIds ?? []), contactId].filter((id): id is string => Boolean(id)))]
}

function normalizeTask(task: Task): Task {
  const collaboratorIds = normalizeCollaboratorIds(task.collaboratorIds, task.contactId)
  const status = task.status ?? 'todo'
  const { priority: _priority, ...taskWithoutPriority } = task as Task & { priority?: unknown }
  return {
    ...taskWithoutPriority,
    nodeType: task.nodeType ?? (task.parentTaskId ? 'subtask' : 'task'),
    activationStatus: task.activationStatus ?? 'active',
    taskType: task.taskType ?? 'task',
    status,
    confirmationStatus: task.confirmationStatus ?? (status === 'pending_confirmation' ? 'waiting' : undefined),
    calendarStatus: task.calendarStatus ?? 'none',
    meetingRoomStatus: task.meetingRoomStatus ?? (task.meetingRoomId ? 'none' : undefined),
    collaboratorIds,
    contactId: task.contactId ?? collaboratorIds[0],
    deliveries: task.deliveries ?? [],
  }
}

function normalizeTaskUpdates(updates: Partial<Task>): Partial<Task> {
  const { priority: _priority, ...next } = updates as Partial<Task> & { priority?: unknown }
  if ('meetingRoomId' in next && !next.meetingRoomId) {
    next.meetingRoomId = undefined
    next.meetingRoomName = undefined
    next.meetingRoomStatus = 'none'
    next.meetingRoomError = undefined
  }
  if (next.status === 'pending_confirmation') {
    next.confirmationStatus = 'waiting'
    next.progress = 0
  }
  if (next.status === 'done') {
    next.progress = 100
  }
  if (next.status && next.status !== 'pending_confirmation' && !('confirmationStatus' in next)) {
    next.confirmationStatus = next.status === 'todo' ? 'accepted' : next.confirmationStatus
  }
  if (!('collaboratorIds' in next) && !('contactId' in next)) return next
  const collaboratorIds = normalizeCollaboratorIds(next.collaboratorIds, next.contactId)
  return {
    ...next,
    collaboratorIds,
    contactId: collaboratorIds[0],
  }
}

function shouldSkipCalendarSyncAfterMeetingCompletion(
  previous: Task,
  task: Task,
  updates: Partial<Task>,
): boolean {
  if (previous.taskType !== 'meeting' || task.taskType !== 'meeting') return false
  if (previous.status === 'done' || task.status !== 'done') return false
  return isStatusProgressOnlyTaskUpdate(updates)
}

function isStatusProgressOnlyTaskUpdate(updates: Partial<Task>): boolean {
  const keys = Object.keys(updates)
  return (
    keys.length > 0 &&
    keys.every(
      (key) =>
        key === 'status' ||
        key === 'progress' ||
        (key === 'confirmationStatus' && updates.confirmationStatus === undefined),
    )
  )
}

function normalizeTeamMemberIds(ownerId: string, teamMemberIds?: string[]): string[] {
  return [...new Set([ownerId, ...(teamMemberIds ?? [])].filter(Boolean))]
}

function normalizeProject(project: Project): Project {
  const projectType = project.projectType ?? 'custom'
  return {
    ...project,
    projectType,
    storageLayout: project.storageLayout ?? 'node_tree',
    teamMemberIds: normalizeTeamMemberIds(project.ownerId, project.teamMemberIds),
    chatStatus: project.chatStatus ?? (project.chatId ? 'active' : 'none'),
  }
}

function normalizeProjectUpdates(updates: Partial<Project>): Partial<Project> {
  if (!('ownerId' in updates) && !('teamMemberIds' in updates)) return updates
  const ownerId = updates.ownerId
  return {
    ...updates,
    teamMemberIds: ownerId ? normalizeTeamMemberIds(ownerId, updates.teamMemberIds) : updates.teamMemberIds,
  }
}

async function logAgentEvent(input: Omit<AgentEventLog, 'id' | 'createdAt'>): Promise<void> {
  const log: AgentEventLog = {
    ...input,
    id: newEntityId('ae'),
    createdAt: new Date().toISOString(),
  }
  await provider().upsertAgentEventLog(log).catch((err) => {
    console.error('[agent-event-log]', err)
    return log
  })
}

function isProjectVisibleToUser(project: Project, tasks: Task[], userId: string): boolean {
  if (project.status === 'archived') return false
  return (
    project.ownerId === userId ||
    normalizeTeamMemberIds(project.ownerId, project.teamMemberIds).includes(userId) ||
    tasks.some((task) => task.projectId === project.id && task.status !== 'archived' && isRelatedTask(task, userId))
  )
}

export async function listResourceIndex(): Promise<ResourceIndexEntry[]> {
  return provider().listResourceIndex()
}

export async function upsertResourceIndexEntry(entry: ResourceIndexEntry): Promise<ResourceIndexEntry> {
  return provider().upsertResourceIndexEntry(entry)
}

export async function listServerFiles(): Promise<ServerFileMetadata[]> {
  return provider().listServerFiles()
}

export async function getServerFile(fileId: string): Promise<ServerFileMetadata | undefined> {
  return provider().getServerFile(fileId)
}

export async function upsertServerFile(file: ServerFileMetadata): Promise<ServerFileMetadata> {
  return provider().upsertServerFile(file)
}

export async function deleteServerFile(fileId: string): Promise<boolean> {
  return provider().deleteServerFile(fileId)
}

export async function listSyncCursors(): Promise<SyncCursor[]> {
  return provider().listSyncCursors()
}

export async function upsertSyncCursor(cursor: SyncCursor): Promise<SyncCursor> {
  return provider().upsertSyncCursor(cursor)
}

export async function listAgentEventLogs(): Promise<AgentEventLog[]> {
  return provider().listAgentEventLogs()
}
