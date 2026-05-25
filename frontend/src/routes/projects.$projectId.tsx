import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { MeetingRoomAvailabilityBoard } from "@/components/meeting-room-availability-board";
import { OperationOverlay, useOperationLock } from "@/components/operation-overlay";
import { isOverdue } from "@/lib/mock";
import { ProgressBar, StatusBadge } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { GanttChart } from "@/components/gantt";
import type { GanttTask } from "@/components/gantt";
import { useCurrentUser } from "@/lib/role-context";
import {
  createProjectChatChannel,
  createTask,
  deleteProjectChatChannel,
  deleteTask,
  fetchMeetingRooms,
  fetchProject,
  instantiateFilmTemplatePhase,
  resolveFilePreviewUrl,
  syncProjectChatChannel,
  updateProjectChatChannel,
  updateTask,
} from "@/lib/api";
import { feishuAlert, feishuModal } from "@/lib/feishu-ui";
import { FILM_TEMPLATE_PHASE_OPTIONS } from "@/lib/film-template";
import {
  Card,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Table,
  Typography,
  Empty,
  Tag,
  Space,
  Spin,
  TextArea,
} from "@douyinfe/semi-ui";
import {
  IconArrowLeft,
  IconChevronDown,
  IconChevronRight,
  IconDelete,
  IconEdit,
  IconFolderOpen,
  IconLock,
  IconPlus,
  IconSync,
} from "@douyinfe/semi-icons";
import { useCallback, useMemo, useState, useEffect } from "react";
import type {
  TaskStatus,
  Task,
  Project,
  Member,
  OKR,
  ProjectChatChannel,
  TaskType,
  TaskResource,
  MeetingRoomCandidate,
} from "@/lib/types";
import { taskCollaboratorIds } from "@/lib/types";
import { dueDateTaskSorters, flattenVisibleTaskTree, isDescendantTask } from "@/lib/task-tree";

const { Title, Text } = Typography;

interface ProjectDetailData {
  project: Project;
  owner: Member;
  avgProgress: number;
  tasks: Task[];
  okrs: OKR[];
  chatChannels: ProjectChatChannel[];
}

type TaskFormState = {
  id?: string;
  title: string;
  projectId: string;
  parentTaskId?: string;
  assigneeId: string;
  assigneeLocked: boolean;
  hasDeliveries: boolean;
  collaboratorIds: string[];
  activationStatus: Task["activationStatus"];
  taskType: TaskType;
  chatChannelId?: string;
  status: TaskStatus;
  progress: number;
  startDate: string;
  dueDate: string;
  meetingStartAt: string;
  meetingEndAt: string;
  meetingRoomId: string;
  meetingRoomName: string;
  prdLink: string;
  kbLink: string;
  resourceRequirement: string;
  deliveryRequirement: string;
};

type ChannelFormState = {
  id?: string;
  name: string;
  purpose: string;
  category: ProjectChatChannel["category"];
  manualMemberIds: string[];
  linkedTaskNodeIds: string[];
  syncMode: ProjectChatChannel["syncMode"];
};

type TaskTableRow = Task & {
  __depth: number;
  __childCount: number;
  __doneChildCount: number;
};

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectDetail,
  notFoundComponent: () => (
    <AppShell>
      <div style={{ padding: 48, textAlign: "center" }}>
        <Empty description="未找到该项目" />
      </div>
    </AppShell>
  ),
});

function ProjectDetail() {
  const { projectId } = Route.useParams();
  const { currentUserId, role, members, authLoading } = useCurrentUser();
  const [data, setData] = useState<ProjectDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const memberMap = useMemo(() => Object.fromEntries(members.map((m) => [m.id, m])), [members]);

  const loadProject = useCallback(async () => {
    setError(null);
    const d = await fetchProject(projectId);
    setData({
      project: d,
      owner: d.owner,
      avgProgress: d.avgProgress,
      tasks: d.tasks,
      okrs: d.okrs,
      chatChannels: d.chatChannels ?? [],
    });
  }, [projectId]);

  useEffect(() => {
    if (authLoading) return;
    loadProject().catch((err) => {
      if (err.message.includes("404")) throw notFound();
      setError(err.message);
    });
  }, [authLoading, loadProject]);

  if (error) {
    return (
      <AppShell>
        <div style={{ padding: 24 }}>
          <Empty description={`加载失败: ${error}`} />
        </div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell>
        <div style={{ padding: 48, textAlign: "center" }}>
          <Spin size="large" />
        </div>
      </AppShell>
    );
  }

  const { project, owner, avgProgress, tasks: pTasks, okrs: projectOkrs, chatChannels } = data;
  const canEdit = role === "Admin" || project.ownerId === currentUserId;
  const teamMemberIds = new Set([project.ownerId, ...(project.teamMemberIds ?? [])]);
  const teamMembers = members.filter((member) => teamMemberIds.has(member.id));

  return (
    <ProjectDetailInner
      project={project}
      owner={owner}
      avgProgress={avgProgress}
      pTasks={pTasks}
      projectOkrs={projectOkrs}
      chatChannels={chatChannels}
      canEdit={canEdit}
      members={teamMembers.length ? teamMembers : members}
      memberMap={memberMap}
      onRefresh={loadProject}
    />
  );
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateTimeLocal(minutesFromNow = 0): string {
  const date = new Date(Date.now() + minutesFromNow * 60_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function channelCategoryLabel(value: ProjectChatChannel["category"]): string {
  const labels: Record<ProjectChatChannel["category"], string> = {
    general: "总群",
    script: "编剧",
    directing: "导演",
    production: "制片",
    post: "后期",
    marketing: "宣发",
    custom: "自定义",
  };
  return labels[value] ?? value;
}

function nodeTypeLabel(task: Task): string {
  if (task.nodeType === "phase") return "阶段";
  if (task.nodeType === "workstream") return "子项目";
  if (task.nodeType === "subtask") return "子任务";
  return "任务";
}

function filmTemplatePhaseNumber(task: Task): number | undefined {
  const match = task.templateNodeId?.match(/^film\.default\.v1:phase:(\d+)$/);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

function blankTask(projectId: string, assigneeId: string): TaskFormState {
  return {
    title: "",
    projectId,
    parentTaskId: undefined,
    assigneeId,
    assigneeLocked: false,
    hasDeliveries: false,
    collaboratorIds: [],
    activationStatus: "active",
    taskType: "task",
    chatChannelId: undefined,
    status: "pending_confirmation",
    progress: 0,
    startDate: today(),
    dueDate: today(),
    meetingStartAt: dateTimeLocal(60),
    meetingEndAt: dateTimeLocal(90),
    meetingRoomId: "",
    meetingRoomName: "",
    prdLink: "",
    kbLink: "",
    resourceRequirement: "",
    deliveryRequirement: "",
  };
}

function taskToForm(task: Task): TaskFormState {
  return {
    id: task.id,
    title: task.title,
    projectId: task.projectId,
    parentTaskId: task.parentTaskId,
    assigneeId: task.assigneeId,
    assigneeLocked: task.status === "done",
    hasDeliveries: task.deliveries.length > 0,
    collaboratorIds: taskCollaboratorIds(task),
    activationStatus: task.activationStatus ?? "active",
    taskType: task.taskType ?? "task",
    chatChannelId: task.chatChannelId,
    status: task.status,
    progress: task.progress,
    startDate: task.startDate ?? task.dueDate,
    dueDate: task.dueDate,
    meetingStartAt: task.meetingStartAt ?? `${task.dueDate}T10:00`,
    meetingEndAt: task.meetingEndAt ?? `${task.dueDate}T10:30`,
    meetingRoomId: task.meetingRoomId ?? "",
    meetingRoomName: task.meetingRoomName ?? "",
    prdLink: task.prdLink ?? "",
    kbLink: task.kbLink ?? "",
    resourceRequirement: task.resourceRequirement ?? "",
    deliveryRequirement: task.deliveryRequirement ?? "",
  };
}

function uniqueMemberIds(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

function meetingAttendeeIds(form: Pick<TaskFormState, "assigneeId" | "collaboratorIds">): string[] {
  return uniqueMemberIds([form.assigneeId, ...form.collaboratorIds]);
}

function ProjectDetailInner({
  project,
  owner,
  avgProgress,
  pTasks,
  projectOkrs,
  chatChannels,
  canEdit,
  members,
  memberMap,
  onRefresh,
}: {
  project: Project;
  owner: Member;
  avgProgress: number;
  pTasks: Task[];
  projectOkrs: OKR[];
  chatChannels: ProjectChatChannel[];
  canEdit: boolean;
  members: Member[];
  memberMap: Record<string, Member>;
  onRefresh: () => Promise<void>;
}) {
  const [taskForm, setTaskForm] = useState<TaskFormState | null>(null);
  const [channelForm, setChannelForm] = useState<ChannelFormState | null>(null);
  const [savingTask, setSavingTask] = useState(false);
  const [savingChannel, setSavingChannel] = useState(false);
  const [syncingChannelId, setSyncingChannelId] = useState<string | null>(null);
  const [loadingPhaseNumber, setLoadingPhaseNumber] = useState<number | null>(null);
  const [appendPhaseNumber, setAppendPhaseNumber] = useState<number | undefined>();
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Set<string>>(() => new Set());
  const { operation, runOperation } = useOperationLock();
  const taskRows = useMemo(
    () => flattenVisibleTaskTree(pTasks, collapsedTaskIds, dueDateTaskSorters),
    [pTasks, collapsedTaskIds],
  );
  const ganttTasks = useMemo<GanttTask[]>(
    () =>
      taskRows.map(({ task: t, depth, childCount, doneChildCount }) => {
        const due = new Date(t.dueDate);
        const start = t.startDate ? new Date(t.startDate) : new Date(due);
        if (!t.startDate)
          start.setDate(start.getDate() - Math.max(7, Math.round((100 - t.progress) * 0.2)));
        return {
          id: t.id,
          title: t.title,
          startDate: start,
          endDate: due,
          progress: t.progress,
          status: t.status,
          assigneeName: memberMap[t.assigneeId]?.name,
          depth,
          childCount,
          doneChildCount,
          collapsed: collapsedTaskIds.has(t.id),
        };
      }),
    [collapsedTaskIds, taskRows, memberMap],
  );

  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterAssignee, setFilterAssignee] = useState<string>("all");
  const storageUrl = canEdit ? (project.wikiUrl ?? project.driveFolderUrl) : undefined;
  const hasProjectStorage = Boolean(project.wikiUrl ?? project.driveFolderUrl);

  const filtered = taskRows.filter(({ task: t }) => {
    if (filterStatus !== "all" && t.status !== filterStatus) return false;
    if (filterAssignee !== "all" && t.assigneeId !== filterAssignee) return false;
    return true;
  });
  const tableRows = filtered.map((row) => ({
    ...row.task,
    __depth: row.depth,
    __childCount: row.childCount,
    __doneChildCount: row.doneChildCount,
  }));
  const taskNodeOptions = pTasks.map((task) => ({
    value: task.id,
    label: `${nodeTypeLabel(task)} · ${task.title}`,
  }));
  const existingFilmPhaseNumbers = new Set(
    pTasks
      .map((task) => filmTemplatePhaseNumber(task))
      .filter((value): value is number => Boolean(value)),
  );
  const appendableFilmPhaseOptions = FILM_TEMPLATE_PHASE_OPTIONS.filter(
    (phase) => !existingFilmPhaseNumbers.has(phase.value),
  );
  const selectedAppendPhaseNumber =
    appendPhaseNumber &&
    appendableFilmPhaseOptions.some((phase) => phase.value === appendPhaseNumber)
      ? appendPhaseNumber
      : appendableFilmPhaseOptions[0]?.value;

  function toggleTaskCollapsed(taskId: string) {
    setCollapsedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function openCreateTask() {
    const assigneeId = members[0]?.id ?? owner.id;
    setTaskForm(blankTask(project.id, assigneeId));
  }

  async function saveTask() {
    if (!taskForm) return;
    const isMeeting = taskForm.taskType === "meeting";
    const attendees = isMeeting ? meetingAttendeeIds(taskForm) : [];
    if (!taskForm.title.trim() || (!isMeeting && !taskForm.assigneeId)) {
      await feishuAlert("无法保存任务", "任务标题和负责人不能为空");
      return;
    }
    if (isMeeting && attendees.length === 0) {
      await feishuAlert("无法保存会议", "请选择参会成员");
      return;
    }
    if (taskForm.taskType === "meeting" && !taskForm.meetingStartAt) {
      await feishuAlert("无法保存会议任务", "会议任务必须设置精确到分钟的开始时间");
      return;
    }
    setSavingTask(true);
    await runOperation(
      {
        title: taskForm.id
          ? isMeeting
            ? "保存会议"
            : "保存任务"
          : isMeeting
            ? "新建会议"
            : "下达任务",
        steps: [
          isMeeting ? "校验会议时间与参会成员" : "校验任务字段与项目成员权限",
          taskForm.id
            ? isMeeting
              ? "写入会议修改"
              : "写入任务修改"
            : isMeeting
              ? "创建会议节点"
              : "创建任务并设置待确认状态",
          isMeeting ? "创建或更新飞书会议日程" : "通知任务负责人进行确认",
          "刷新项目看板",
        ],
        successTitle: taskForm.id
          ? isMeeting
            ? "会议已保存"
            : "任务已保存"
          : isMeeting
            ? "会议已创建"
            : "任务已下达",
        successMessage: isMeeting
          ? "会议已保存，飞书日程已同步。"
          : taskForm.id
            ? "任务修改已保存。"
            : "任务已下达给负责人，正在等待负责人确认。",
        failureTitle: taskForm.id
          ? isMeeting
            ? "保存会议失败"
            : "保存任务失败"
          : isMeeting
            ? "新建会议失败"
            : "下达任务失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "任务操作失败"),
      },
      async () => {
        const isEditingTask = Boolean(taskForm.id);
        const payload = {
          title: taskForm.title.trim(),
          projectId: project.id,
          parentTaskId: taskForm.parentTaskId,
          activationStatus: taskForm.activationStatus,
          taskType: taskForm.taskType,
          chatChannelId: taskForm.chatChannelId,
          assigneeId: isMeeting ? attendees[0] : taskForm.assigneeId,
          collaboratorIds: isMeeting ? attendees.slice(1) : taskForm.collaboratorIds,
          status: isMeeting
            ? isEditingTask
              ? taskForm.status
              : ("todo" as TaskStatus)
            : isEditingTask
              ? taskForm.status
              : ("pending_confirmation" as TaskStatus),
          progress: isMeeting
            ? isEditingTask
              ? taskForm.progress
              : 0
            : isEditingTask
              ? Math.max(0, Math.min(100, Number(taskForm.progress) || 0))
              : 0,
          startDate: taskForm.startDate,
          dueDate:
            taskForm.taskType === "meeting"
              ? taskForm.meetingStartAt.slice(0, 10)
              : taskForm.dueDate,
          meetingStartAt: taskForm.taskType === "meeting" ? taskForm.meetingStartAt : undefined,
          meetingEndAt: taskForm.taskType === "meeting" ? taskForm.meetingEndAt : undefined,
          meetingRoomId: taskForm.taskType === "meeting" ? taskForm.meetingRoomId : "",
          meetingRoomName: taskForm.taskType === "meeting" ? taskForm.meetingRoomName : "",
          prdLink: taskForm.prdLink.trim() || undefined,
          kbLink: taskForm.kbLink.trim() || undefined,
          resourceRequirement: taskForm.resourceRequirement.trim() || undefined,
          deliveryRequirement: taskForm.deliveryRequirement.trim() || undefined,
        };
        if (taskForm.id) await updateTask(taskForm.id, payload);
        else await createTask(payload);
        setTaskForm(null);
        await onRefresh();
      },
    );
    setSavingTask(false);
  }

  async function activateTask(task: Task) {
    await runOperation(
      {
        title: "下达任务",
        steps: ["切换任务为待确认", "通知负责人进行确认", "推送项目群状态", "刷新项目看板"],
        successTitle: "任务已下达",
        successMessage: "任务已进入待确认状态，负责人确认后才会真正拉起。",
        failureTitle: "下达任务失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "下达任务失败"),
      },
      async () => {
        await updateTask(task.id, {
          activationStatus: "active",
          status: "pending_confirmation",
          progress: 0,
        });
        await onRefresh();
      },
    );
  }

  async function loadFilmTemplatePhase(task: TaskTableRow) {
    const phaseNumber = filmTemplatePhaseNumber(task);
    if (!phaseNumber) return;
    setLoadingPhaseNumber(phaseNumber);
    try {
      await runOperation(
        {
          title: "加载阶段任务",
          steps: ["读取影视模板阶段", "写入该阶段任务树", "绑定项目总群", "刷新项目看板"],
          successTitle: "阶段任务已加载",
          successMessage: `「${task.title}」下的模板任务已加载。`,
          failureTitle: "加载阶段失败",
          failureMessage: (err) => (err instanceof Error ? err.message : "加载阶段失败"),
        },
        async () => {
          await instantiateFilmTemplatePhase(project.id, phaseNumber);
          setCollapsedTaskIds((current) => {
            const next = new Set(current);
            next.delete(task.id);
            return next;
          });
          await onRefresh();
        },
      );
    } finally {
      setLoadingPhaseNumber(null);
    }
  }

  async function appendFilmTemplatePhase() {
    if (!selectedAppendPhaseNumber) return;
    const phase = FILM_TEMPLATE_PHASE_OPTIONS.find(
      (item) => item.value === selectedAppendPhaseNumber,
    );
    setLoadingPhaseNumber(selectedAppendPhaseNumber);
    try {
      await runOperation(
        {
          title: "追加影视阶段",
          steps: [
            "读取影视模板阶段",
            "追加阶段任务树",
            "提交云盘与项目总群后台同步",
            "刷新项目看板",
          ],
          successTitle: "阶段已追加",
          successMessage: `「${phase?.label ?? `第 ${selectedAppendPhaseNumber} 阶段`}」已追加到项目中，云盘和项目总群会在后台继续补齐。`,
          failureTitle: "追加阶段失败",
          failureMessage: (err) => (err instanceof Error ? err.message : "追加阶段失败"),
        },
        async () => {
          await instantiateFilmTemplatePhase(project.id, selectedAppendPhaseNumber);
          setAppendPhaseNumber(undefined);
          await onRefresh();
        },
      );
    } finally {
      setLoadingPhaseNumber(null);
    }
  }

  function openCreateChannel() {
    setChannelForm({
      name: "",
      purpose: "",
      category: "custom",
      manualMemberIds: [project.ownerId],
      linkedTaskNodeIds: [],
      syncMode: "auto",
    });
  }

  function channelToForm(channel: ProjectChatChannel): ChannelFormState {
    return {
      id: channel.id,
      name: channel.name,
      purpose: channel.purpose ?? "",
      category: channel.category,
      manualMemberIds: channel.manualMemberIds ?? [],
      linkedTaskNodeIds: channel.linkedTaskNodeIds ?? [],
      syncMode: channel.syncMode,
    };
  }

  async function saveChannel() {
    if (!channelForm) return;
    if (!channelForm.name.trim()) {
      await feishuAlert("无法保存群聊", "群聊名称不能为空");
      return;
    }
    setSavingChannel(true);
    await runOperation(
      {
        title: channelForm.id ? "保存群聊" : "新建群聊",
        steps: ["校验群聊配置", "写入群聊配置", "同步飞书群成员", "刷新项目看板"],
        successTitle: "群聊已保存",
        successMessage: "群聊配置已保存，自动同步流程已完成。",
        failureTitle: "保存群聊失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "保存群聊失败"),
      },
      async () => {
        const payload = {
          name: channelForm.name.trim(),
          purpose: channelForm.purpose.trim() || undefined,
          category: channelForm.category,
          manualMemberIds: channelForm.manualMemberIds,
          linkedTaskNodeIds: channelForm.linkedTaskNodeIds,
          syncMode: channelForm.syncMode,
        };
        if (channelForm.id) await updateProjectChatChannel(project.id, channelForm.id, payload);
        else await createProjectChatChannel(project.id, payload);
        setChannelForm(null);
        await onRefresh();
      },
    );
    setSavingChannel(false);
  }

  async function syncChannel(channel: ProjectChatChannel) {
    setSyncingChannelId(channel.id);
    await runOperation(
      {
        title: "同步群聊",
        steps: ["读取项目成员与任务节点", "更新飞书群信息", "同步群成员", "刷新项目看板"],
        successTitle: "群聊已同步",
        successMessage: `「${channel.name}」已同步完成。`,
        failureTitle: "同步群聊失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "同步群聊失败"),
      },
      async () => {
        await syncProjectChatChannel(project.id, channel.id);
        await onRefresh();
      },
    );
    setSyncingChannelId(null);
  }

  async function removeChannel(channel: ProjectChatChannel) {
    const confirmed = await feishuModal("删除群聊配置", `确认删除「${channel.name}」？`, [
      { text: "取消" },
      { text: "删除", color: "#d83931" },
    ]);
    if (!confirmed.confirm) return;
    await runOperation(
      {
        title: "删除群聊",
        steps: ["确认群聊配置", "解散或移除飞书群", "删除系统配置", "刷新项目看板"],
        successTitle: "群聊已删除",
        successMessage: `「${channel.name}」已删除。`,
        failureTitle: "删除群聊失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "删除群聊失败"),
      },
      async () => {
        await deleteProjectChatChannel(project.id, channel.id);
        await onRefresh();
      },
    );
  }

  async function handleDeleteTask(task: Task) {
    const confirmed = await feishuModal("删除任务", `确认删除「${task.title}」？`, [
      { text: "取消" },
      { text: "删除", color: "#d83931" },
    ]);
    if (!confirmed.confirm) return;
    await runOperation(
      {
        title: "删除任务",
        steps: ["确认任务树范围", "递归删除子任务", "清理交付记录", "刷新项目看板"],
        successTitle: "任务已删除",
        successMessage: `「${task.title}」及其子任务已删除。`,
        failureTitle: "删除任务失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "删除任务失败"),
      },
      async () => {
        await deleteTask(task.id);
        await onRefresh();
      },
    );
  }

  const taskColumns = [
    {
      title: "任务",
      dataIndex: "title",
      render: (_: string, t: TaskTableRow) => (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            paddingLeft: (t.__depth ?? 0) * 22,
          }}
        >
          {(t.__childCount ?? 0) > 0 ? (
            <Button
              icon={collapsedTaskIds.has(t.id) ? <IconChevronRight /> : <IconChevronDown />}
              theme="borderless"
              type="tertiary"
              size="small"
              aria-label={collapsedTaskIds.has(t.id) ? "展开子任务" : "收起子任务"}
              onClick={(event) => {
                event.stopPropagation();
                toggleTaskCollapsed(t.id);
              }}
              style={{ width: 20, height: 20, minWidth: 20, padding: 0 }}
            />
          ) : (
            <span style={{ width: 20, flexShrink: 0 }} />
          )}
          {t.nodeType === "phase" || t.nodeType === "workstream" ? (
            <Tag size="small" color={t.nodeType === "phase" ? "green" : "cyan"}>
              {t.nodeType === "phase" ? "阶段" : "子项目"}
            </Tag>
          ) : null}
          {t.activationStatus === "draft" && (
            <Tag size="small" color="grey">
              草稿
            </Tag>
          )}
          {t.__depth ? (
            <Text type="tertiary" size="small">
              └
            </Text>
          ) : null}
          <Text style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t.title}
          </Text>
          {(t.__childCount ?? 0) > 0 && (
            <Tag size="small" color="blue">
              子任务 {t.__doneChildCount}/{t.__childCount}
            </Tag>
          )}
          {canEdit &&
            project.projectType === "film" &&
            t.nodeType === "phase" &&
            (t.__childCount ?? 0) === 0 &&
            filmTemplatePhaseNumber(t) && (
              <Button
                size="small"
                theme="borderless"
                type="primary"
                loading={loadingPhaseNumber === filmTemplatePhaseNumber(t)}
                onClick={(event) => {
                  event.stopPropagation();
                  loadFilmTemplatePhase(t);
                }}
              >
                加载阶段任务
              </Button>
            )}
        </div>
      ),
    },
    {
      title: "负责人",
      dataIndex: "assigneeId",
      render: (assigneeId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={assigneeId} size="small" />
          <Text size="small">{memberMap[assigneeId]?.name ?? "未知"}</Text>
        </div>
      ),
    },
    {
      title: "截止",
      dataIndex: "dueDate",
      render: (dueDate: string, t: TaskTableRow) => {
        const overdue = isOverdue(dueDate, t.status);
        return (
          <Text
            size="small"
            style={{
              color: overdue ? "var(--semi-color-danger)" : undefined,
              fontWeight: overdue ? 600 : undefined,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {dueDate}
          </Text>
        );
      },
    },
    {
      title: "进度",
      dataIndex: "progress",
      render: (progress: number) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <ProgressBar value={progress} />
          <Text
            size="small"
            style={{ fontVariantNumeric: "tabular-nums", width: 32, textAlign: "right" }}
          >
            {progress}%
          </Text>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      render: (status: string, t: TaskTableRow) => {
        const overdue = isOverdue(t.dueDate, t.status);
        return <StatusBadge status={status as TaskStatus} overdue={overdue} />;
      },
    },
    {
      title: "资料/交付",
      dataIndex: "resources",
      render: (_: TaskResource[] | undefined, task: TaskTableRow) => <AssetLinks task={task} />,
    },
    ...(canEdit
      ? [
          {
            title: "",
            dataIndex: "id",
            render: (_: string, task: TaskTableRow) => (
              <Space>
                {task.activationStatus === "draft" &&
                  task.nodeType !== "phase" &&
                  task.nodeType !== "workstream" && (
                    <Button theme="borderless" size="small" onClick={() => activateTask(task)}>
                      下达
                    </Button>
                  )}
                <Button
                  icon={<IconEdit />}
                  theme="borderless"
                  size="small"
                  onClick={() => setTaskForm(taskToForm(task))}
                />
                <Button
                  icon={<IconDelete />}
                  theme="borderless"
                  size="small"
                  type="danger"
                  onClick={() => handleDeleteTask(task)}
                />
              </Space>
            ),
          },
        ]
      : []),
  ];

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1500, display: "flex", flexDirection: "column", gap: 20 }}
      >
        <Link
          to="/projects"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 12,
            color: "var(--semi-color-text-2)",
          }}
        >
          <IconArrowLeft size="small" /> 返回项目列表
        </Link>

        <Card style={{ borderRadius: 8 }} bodyStyle={{ padding: 20 }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 16,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text type="tertiary" size="small" style={{ fontFamily: "monospace" }}>
                {project.code}
              </Text>
              <Title heading={3} style={{ margin: "4px 0 0" }}>
                {project.name}
              </Title>
              <Text type="tertiary" size="small" style={{ marginTop: 6, display: "block" }}>
                {project.description}
              </Text>
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Avatar userId={owner.id} size="small" />{" "}
                  <Text type="tertiary" size="small">
                    负责人 {owner.name}
                  </Text>
                </div>
                <Text type="tertiary" size="small">
                  周期 {project.startDate} → {project.endDate}
                </Text>
                <Text type="tertiary" size="small">
                  状态{" "}
                  {project.status === "active"
                    ? "进行中"
                    : project.status === "paused"
                      ? "已暂停"
                      : "已归档"}
                </Text>
                <Tag color={project.projectType === "film" ? "green" : "grey"} size="small">
                  {project.projectType === "film" ? "影视项目" : "普通项目"}
                </Tag>
                {storageUrl && (
                  <a
                    href={storageUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: "none" }}
                  >
                    <Button
                      icon={<IconFolderOpen />}
                      size="small"
                      theme="borderless"
                      type="tertiary"
                    >
                      项目文件夹
                    </Button>
                  </a>
                )}
                {!storageUrl && hasProjectStorage ? (
                  <Tag color="grey" size="small">
                    <Space spacing={4}>
                      <IconLock size="small" />
                      项目文件夹仅负责人/管理员可打开
                    </Space>
                  </Tag>
                ) : null}
                {project.storageStatus === "error" && (
                  <Tag color="red" size="small">
                    文件结构同步失败
                  </Tag>
                )}
              </div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <Text type="tertiary" size="small">
                项目进度
              </Text>
              <div
                style={{
                  fontSize: 28,
                  fontWeight: 600,
                  color: "var(--semi-color-primary)",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: 0,
                }}
              >
                {avgProgress}%
              </div>
              <div style={{ width: 128, marginTop: 4 }}>
                <ProgressBar value={avgProgress} />
              </div>
            </div>
          </div>
          {!canEdit && (
            <div
              style={{
                marginTop: 12,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "var(--semi-color-text-2)",
                background: "var(--semi-color-fill-0)",
                padding: "4px 8px",
                borderRadius: 4,
              }}
            >
              <IconLock size="small" /> 你无权编辑该项目的基础信息
            </div>
          )}
        </Card>

        <Card
          title="本季度 OKR"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            <Text
              type="tertiary"
              size="small"
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <IconLock size="small" /> OKR 仅可由 OKR 负责人在多维表格中维护
            </Text>
          }
        >
          {projectOkrs.length === 0 && (
            <Text type="tertiary" size="small">
              暂无 OKR
            </Text>
          )}
          {projectOkrs.map((o) => (
            <div key={o.id} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Tag color="grey" size="small">
                  {o.quarter}
                </Tag>
                <Text style={{ fontWeight: 500 }}>O：{o.objective}</Text>
              </div>
              <ul
                style={{
                  marginTop: 8,
                  marginLeft: 16,
                  listStyle: "none",
                  padding: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {o.keyResults.map((kr) => (
                  <li
                    key={kr.id}
                    style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14 }}
                  >
                    <Text type="tertiary" size="small" style={{ width: 24 }}>
                      KR
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {kr.text}
                    </Text>
                    <div style={{ width: 128 }}>
                      <ProgressBar value={kr.progress} />
                    </div>
                    <Text
                      type="tertiary"
                      size="small"
                      style={{ fontVariantNumeric: "tabular-nums", width: 36, textAlign: "right" }}
                    >
                      {kr.progress}%
                    </Text>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>

        <Card
          title="项目群聊"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            canEdit ? (
              <Button icon={<IconPlus />} size="small" onClick={openCreateChannel}>
                新增群聊
              </Button>
            ) : null
          }
        >
          <Table
            columns={[
              {
                title: "群聊",
                dataIndex: "name",
                render: (_: string, channel: ProjectChatChannel) => (
                  <div style={{ display: "grid", gap: 2 }}>
                    <Space>
                      <Text style={{ fontWeight: 600 }}>{channel.name}</Text>
                      <Tag size="small" color="blue">
                        {channelCategoryLabel(channel.category)}
                      </Tag>
                      <Tag
                        size="small"
                        color={
                          channel.status === "active"
                            ? "green"
                            : channel.status === "error"
                              ? "red"
                              : "grey"
                        }
                      >
                        {channel.status === "active"
                          ? "已同步"
                          : channel.status === "error"
                            ? "异常"
                            : "未同步"}
                      </Tag>
                    </Space>
                    {channel.purpose && (
                      <Text type="tertiary" size="small">
                        {channel.purpose}
                      </Text>
                    )}
                    {channel.chatError && (
                      <Text type="danger" size="small">
                        {channel.chatError}
                      </Text>
                    )}
                  </div>
                ),
              },
              {
                title: "成员/节点",
                dataIndex: "manualMemberIds",
                render: (_: string[], channel: ProjectChatChannel) => (
                  <Text type="tertiary" size="small">
                    成员 {channel.manualMemberIds?.length ?? 0} · 绑定节点{" "}
                    {channel.linkedTaskNodeIds?.length ?? 0}
                  </Text>
                ),
              },
              ...(canEdit
                ? [
                    {
                      title: "",
                      dataIndex: "id",
                      render: (_: string, channel: ProjectChatChannel) => (
                        <Space>
                          <Button
                            icon={<IconSync />}
                            theme="borderless"
                            size="small"
                            loading={syncingChannelId === channel.id}
                            onClick={() => syncChannel(channel)}
                          />
                          <Button
                            icon={<IconEdit />}
                            theme="borderless"
                            size="small"
                            onClick={() => setChannelForm(channelToForm(channel))}
                          />
                          <Button
                            icon={<IconDelete />}
                            theme="borderless"
                            size="small"
                            type="danger"
                            onClick={() => removeChannel(channel)}
                          />
                        </Space>
                      ),
                    },
                  ]
                : []),
            ]}
            dataSource={chatChannels}
            rowKey="id"
            pagination={false}
            size="small"
            empty={<Empty description="暂无群聊配置" />}
          />
        </Card>

        <Card
          title="任务列表"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            <Space>
              <Select
                value={filterStatus}
                onChange={(val) => setFilterStatus(val as string)}
                style={{ width: 120 }}
                showClear
                optionList={[
                  { value: "all", label: "全部状态" },
                  { value: "pending_confirmation", label: "待确认" },
                  { value: "todo", label: "待开始" },
                  { value: "doing", label: "进行中" },
                  { value: "blocked", label: "阻塞" },
                  { value: "done", label: "已完成" },
                ]}
              />
              <Select
                value={filterAssignee}
                onChange={(val) => setFilterAssignee(val as string)}
                style={{ width: 140 }}
                showClear
                filter
                optionList={[
                  { value: "all", label: "全部负责人" },
                  ...members.map((m) => ({ value: m.id, label: m.name })),
                ]}
              />
              {canEdit &&
                project.projectType === "film" &&
                appendableFilmPhaseOptions.length > 0 && (
                  <>
                    <Select
                      value={selectedAppendPhaseNumber}
                      onChange={(value) => setAppendPhaseNumber(Number(value))}
                      style={{ width: 180 }}
                      optionList={appendableFilmPhaseOptions.map((phase) => ({
                        value: phase.value,
                        label: phase.label,
                      }))}
                    />
                    <Button
                      icon={<IconPlus />}
                      theme="borderless"
                      type="primary"
                      size="small"
                      loading={selectedAppendPhaseNumber === loadingPhaseNumber}
                      onClick={appendFilmTemplatePhase}
                    >
                      追加阶段
                    </Button>
                  </>
                )}
              {canEdit && (
                <Button
                  icon={<IconPlus />}
                  theme="solid"
                  type="primary"
                  size="small"
                  onClick={openCreateTask}
                >
                  下达任务
                </Button>
              )}
            </Space>
          }
        >
          <Table
            columns={taskColumns}
            dataSource={tableRows}
            rowKey="id"
            pagination={false}
            size="small"
            empty={<Empty description="暂无符合条件的任务" />}
          />
        </Card>

        <Card title="甘特图" style={{ borderRadius: 8 }}>
          <GanttChart tasks={ganttTasks} onToggleTask={toggleTaskCollapsed} />
        </Card>
      </div>
      <TaskModal
        form={taskForm}
        members={members}
        tasks={pTasks}
        chatChannels={chatChannels}
        saving={savingTask}
        onChange={setTaskForm}
        onCancel={() => setTaskForm(null)}
        onSave={saveTask}
      />
      <ChannelModal
        form={channelForm}
        members={members}
        taskNodeOptions={taskNodeOptions}
        saving={savingChannel}
        onChange={setChannelForm}
        onCancel={() => setChannelForm(null)}
        onSave={saveChannel}
      />
      <OperationOverlay operation={operation} />
    </AppShell>
  );
}

function TaskModal({
  form,
  members,
  tasks,
  chatChannels,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  form: TaskFormState | null;
  members: Member[];
  tasks: Task[];
  chatChannels: ProjectChatChannel[];
  saving: boolean;
  onChange: (form: TaskFormState | null) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const [meetingRooms, setMeetingRooms] = useState<MeetingRoomCandidate[]>([]);
  const [meetingRoomsLoading, setMeetingRoomsLoading] = useState(false);
  const [meetingRoomsError, setMeetingRoomsError] = useState<string | null>(null);
  const formTaskType = form?.taskType;
  const formMeetingStartAt = form?.meetingStartAt;
  const formMeetingEndAt = form?.meetingEndAt;

  useEffect(() => {
    if (formTaskType !== "meeting" || !formMeetingStartAt || !formMeetingEndAt) {
      setMeetingRooms([]);
      setMeetingRoomsError(null);
      setMeetingRoomsLoading(false);
      return;
    }

    let cancelled = false;
    setMeetingRoomsLoading(true);
    setMeetingRoomsError(null);
    const timer = window.setTimeout(() => {
      fetchMeetingRooms(formMeetingStartAt, formMeetingEndAt)
        .then((rooms) => {
          if (!cancelled) setMeetingRooms(rooms);
        })
        .catch((err) => {
          if (cancelled) return;
          setMeetingRooms([]);
          setMeetingRoomsError(err instanceof Error ? err.message : "会议室查询失败");
        })
        .finally(() => {
          if (!cancelled) setMeetingRoomsLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [formTaskType, formMeetingStartAt, formMeetingEndAt]);

  if (!form) return null;
  const parentOptions = tasks
    .filter(
      (task) => task.id !== form.id && (!form.id || !isDescendantTask(form.id, task.id, tasks)),
    )
    .map((task) => ({ value: task.id, label: task.title }));
  const isEditing = Boolean(form.id);
  const isMeeting = form.taskType === "meeting";
  const attendees = meetingAttendeeIds(form);
  const selectedRoomAvailable =
    !form.meetingRoomId ||
    meetingRooms.some((room) => room.roomId === form.meetingRoomId && room.available);
  const roomOptions = [
    ...meetingRooms.map((room) => ({
      value: room.roomId,
      label: `${room.roomName}${room.capacity ? ` · ${room.capacity}人` : ""} · ${
        room.available ? "可预约" : "已占用"
      }`,
      disabled: !room.available,
    })),
    ...(form.meetingRoomId && !selectedRoomAvailable
      ? [
          {
            value: form.meetingRoomId,
            label: `${form.meetingRoomName || form.meetingRoomId}（当前时间不可用）`,
            disabled: true,
          },
        ]
      : []),
  ];
  const statusOptions = [
    { value: "pending_confirmation", label: "待确认" },
    { value: "todo", label: "待开始" },
    { value: "doing", label: "进行中" },
    { value: "blocked", label: "阻塞" },
    ...(form.hasDeliveries || form.status === "done" ? [{ value: "done", label: "已完成" }] : []),
  ];
  const meetingScheduleDate = form.meetingStartAt ? form.meetingStartAt.slice(0, 10) : form.dueDate;
  return (
    <Modal
      title={form.id ? "编辑任务" : "下达任务"}
      visible
      onCancel={onCancel}
      onOk={onSave}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      centered
      className="pm-dialog-modal"
      width={isMeeting ? "min(880px, calc(100vw - 24px))" : "min(560px, calc(100vw - 24px))"}
      style={{ maxWidth: "calc(100vw - 24px)" }}
    >
      <div className="pm-dialog-form">
        <Labeled label="任务标题">
          <Input
            value={form.title}
            onChange={(value) => onChange({ ...form, title: value })}
            placeholder="输入任务标题"
          />
        </Labeled>
        <Labeled label="任务类型">
          <Select
            value={form.taskType}
            onChange={(value) => {
              const taskType = value as TaskType;
              const attendeeIds = meetingAttendeeIds(form);
              const nextAssigneeId = attendeeIds[0] ?? form.assigneeId;
              onChange({
                ...form,
                taskType,
                dueDate: taskType === "meeting" ? form.meetingStartAt.slice(0, 10) : form.dueDate,
                assigneeId: taskType === "meeting" ? nextAssigneeId : form.assigneeId,
                collaboratorIds:
                  taskType === "meeting"
                    ? uniqueMemberIds([nextAssigneeId, ...attendeeIds])
                    : form.collaboratorIds.filter((id) => id !== form.assigneeId),
                status: taskType === "meeting" ? "todo" : form.status,
                progress: taskType === "meeting" ? 0 : form.progress,
              });
            }}
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 520 }}
            zIndex={1300}
            optionList={[
              { value: "task", label: "普通任务" },
              { value: "meeting", label: "会议" },
            ]}
          />
        </Labeled>
        <Labeled label="父任务">
          <Select
            value={form.parentTaskId}
            onChange={(value) => onChange({ ...form, parentTaskId: value as string | undefined })}
            filter
            showClear
            placeholder="不选择则作为项目下的一级任务"
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 520 }}
            zIndex={1300}
            optionList={parentOptions}
          />
        </Labeled>
        <Labeled label="任务群聊">
          <Select
            value={form.chatChannelId}
            onChange={(value) => onChange({ ...form, chatChannelId: value as string | undefined })}
            filter
            showClear
            placeholder="不选择则使用项目总群"
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 520 }}
            zIndex={1300}
            optionList={chatChannels.map((channel) => ({ value: channel.id, label: channel.name }))}
          />
        </Labeled>
        {isMeeting ? (
          <Labeled label="参会成员">
            <Select
              value={attendees}
              onChange={(value) => {
                const ids = Array.isArray(value) ? uniqueMemberIds(value as string[]) : [];
                onChange({
                  ...form,
                  assigneeId: ids[0] ?? form.assigneeId,
                  collaboratorIds: ids,
                });
              }}
              multiple
              filter
              showClear
              maxTagCount={3}
              style={{ width: "100%" }}
              placeholder="选择参会成员"
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 520 }}
              zIndex={1300}
              optionList={members.map((member) => ({ value: member.id, label: member.name }))}
            />
          </Labeled>
        ) : (
          <>
            <div className="pm-dialog-grid">
              <Labeled label="负责人">
                <Select
                  value={form.assigneeId}
                  onChange={(value) => onChange({ ...form, assigneeId: value as string })}
                  disabled={form.assigneeLocked}
                  filter
                  style={{ width: "100%" }}
                  dropdownClassName="pm-dialog-select-dropdown"
                  dropdownStyle={{ maxWidth: 520 }}
                  zIndex={1300}
                  optionList={members.map((member) => ({ value: member.id, label: member.name }))}
                />
              </Labeled>
              <Labeled label="协作者">
                <Select
                  value={form.collaboratorIds}
                  onChange={(value) =>
                    onChange({
                      ...form,
                      collaboratorIds: Array.isArray(value) ? (value as string[]) : [],
                    })
                  }
                  multiple
                  filter
                  showClear
                  maxTagCount={2}
                  style={{ width: "100%" }}
                  placeholder="可选择多个协作者"
                  dropdownClassName="pm-dialog-select-dropdown"
                  dropdownStyle={{ maxWidth: 520 }}
                  zIndex={1300}
                  optionList={members.map((member) => ({ value: member.id, label: member.name }))}
                />
              </Labeled>
            </div>
            <div className="pm-dialog-grid">
              <Labeled label="状态">
                <Select
                  value={isEditing ? form.status : "pending_confirmation"}
                  onChange={(value) => onChange({ ...form, status: value as TaskStatus })}
                  disabled={!isEditing}
                  style={{ width: "100%" }}
                  dropdownClassName="pm-dialog-select-dropdown"
                  dropdownStyle={{ maxWidth: 520 }}
                  zIndex={1300}
                  optionList={
                    isEditing ? statusOptions : [{ value: "pending_confirmation", label: "待确认" }]
                  }
                />
              </Labeled>
            </div>
            <div className="pm-dialog-grid">
              <Labeled label="开始时间">
                <Input
                  type="date"
                  value={form.startDate}
                  onChange={(value) => onChange({ ...form, startDate: value })}
                />
              </Labeled>
              <Labeled label="截止时间">
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(value) => onChange({ ...form, dueDate: value })}
                />
              </Labeled>
            </div>
          </>
        )}
        {form.taskType === "meeting" ? (
          <>
            <div className="pm-dialog-grid">
              <Labeled label="会议开始时间">
                <Input
                  type="datetime-local"
                  value={form.meetingStartAt}
                  onChange={(value) =>
                    onChange({ ...form, meetingStartAt: value, dueDate: value.slice(0, 10) })
                  }
                />
              </Labeled>
              <Labeled label="会议结束时间">
                <Input
                  type="datetime-local"
                  value={form.meetingEndAt}
                  onChange={(value) => onChange({ ...form, meetingEndAt: value })}
                />
              </Labeled>
            </div>
            <Labeled label="会议室">
              <Select
                value={form.meetingRoomId || undefined}
                onChange={(value) => {
                  const roomId = typeof value === "string" ? value : "";
                  const room = meetingRooms.find((item) => item.roomId === roomId);
                  onChange({
                    ...form,
                    meetingRoomId: roomId,
                    meetingRoomName: room?.roomName ?? "",
                  });
                }}
                filter
                showClear
                loading={meetingRoomsLoading}
                style={{ width: "100%" }}
                placeholder={meetingRoomsLoading ? "正在查询可预约会议室" : "选择可预约会议室"}
                emptyContent={meetingRoomsLoading ? "正在查询..." : "当前时间段没有可预约会议室"}
                dropdownClassName="pm-dialog-select-dropdown"
                dropdownStyle={{ maxWidth: 520, maxHeight: 240, overflow: "auto" }}
                zIndex={1300}
                optionList={roomOptions}
              />
              {meetingRoomsError ? (
                <Text type="danger" size="small">
                  {meetingRoomsError}
                </Text>
              ) : form.meetingRoomId && !selectedRoomAvailable ? (
                <Text type="danger" size="small">
                  该会议室在当前时间段不可预约，请重新选择。
                </Text>
              ) : form.meetingRoomId ? (
                <Text type="success" size="small">
                  该会议室当前可预约，保存时会再次校验。
                </Text>
              ) : (
                <Text type="tertiary" size="small">
                  未选择会议室时仅创建飞书日程和视频会议。
                </Text>
              )}
            </Labeled>
            <MeetingRoomAvailabilityBoard
              date={meetingScheduleDate}
              selectedStartAt={form.meetingStartAt}
              selectedEndAt={form.meetingEndAt}
              selectedRoomId={form.meetingRoomId}
            />
          </>
        ) : null}
        {!isMeeting ? (
          <div className="pm-dialog-grid">
            <Labeled label="进度">
              <InputNumber
                min={0}
                max={100}
                value={isEditing ? form.progress : 0}
                suffix="%"
                disabled={!isEditing}
                style={{ width: "100%" }}
                onChange={(value) => onChange({ ...form, progress: Number(value) || 0 })}
              />
            </Labeled>
          </div>
        ) : null}
        <Labeled label="飞书文档 / PRD 链接">
          <Input
            value={form.prdLink}
            onChange={(value) => onChange({ ...form, prdLink: value })}
            placeholder="粘贴飞书文档、需求说明或资料链接"
          />
        </Labeled>
        <Labeled label="资料链接">
          <Input
            value={form.kbLink}
            onChange={(value) => onChange({ ...form, kbLink: value })}
            placeholder="粘贴参考资料、飞书文档或外部资料链接"
          />
        </Labeled>
        <Labeled label="任务所需资源">
          <TextArea
            value={form.resourceRequirement}
            onChange={(value) => onChange({ ...form, resourceRequirement: value })}
            autosize={{ minRows: 2, maxRows: 4 }}
            placeholder="说明完成任务需要参考或准备的资料"
          />
        </Labeled>
        <Labeled label="交付物要求">
          <TextArea
            value={form.deliveryRequirement}
            onChange={(value) => onChange({ ...form, deliveryRequirement: value })}
            autosize={{ minRows: 2, maxRows: 4 }}
            placeholder="说明交付文件格式、内容和验收标准"
          />
        </Labeled>
      </div>
    </Modal>
  );
}

function ChannelModal({
  form,
  members,
  taskNodeOptions,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  form: ChannelFormState | null;
  members: Member[];
  taskNodeOptions: { value: string; label: string }[];
  saving: boolean;
  onChange: (form: ChannelFormState | null) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (!form) return null;
  return (
    <Modal
      title={form.id ? "编辑项目群聊" : "新增项目群聊"}
      visible
      onCancel={onCancel}
      onOk={onSave}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      centered
      className="pm-dialog-modal"
      width="min(600px, calc(100vw - 24px))"
      style={{ maxWidth: "calc(100vw - 24px)" }}
    >
      <div className="pm-dialog-form">
        <Labeled label="群聊名称">
          <Input
            value={form.name}
            onChange={(value) => onChange({ ...form, name: value })}
            placeholder="例如：编剧剧本群"
          />
        </Labeled>
        <div className="pm-dialog-grid">
          <Labeled label="群聊类型">
            <Select
              value={form.category}
              onChange={(value) =>
                onChange({ ...form, category: value as ProjectChatChannel["category"] })
              }
              style={{ width: "100%" }}
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 560 }}
              zIndex={1300}
              optionList={[
                { value: "general", label: "总群" },
                { value: "script", label: "编剧" },
                { value: "directing", label: "导演" },
                { value: "production", label: "制片" },
                { value: "post", label: "后期" },
                { value: "marketing", label: "宣发" },
                { value: "custom", label: "自定义" },
              ]}
            />
          </Labeled>
          <Labeled label="同步方式">
            <Select
              value={form.syncMode}
              onChange={(value) =>
                onChange({ ...form, syncMode: value as ProjectChatChannel["syncMode"] })
              }
              style={{ width: "100%" }}
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 560 }}
              zIndex={1300}
              optionList={[
                { value: "auto", label: "自动同步绑定节点成员" },
                { value: "manual", label: "仅同步固定成员" },
              ]}
            />
          </Labeled>
        </div>
        <Labeled label="固定成员">
          <Select
            value={form.manualMemberIds}
            onChange={(value) =>
              onChange({
                ...form,
                manualMemberIds: Array.isArray(value) ? (value as string[]) : [],
              })
            }
            multiple
            filter
            showClear
            maxTagCount={3}
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 560 }}
            zIndex={1300}
            optionList={members.map((member) => ({ value: member.id, label: member.name }))}
          />
        </Labeled>
        <Labeled label="绑定任务节点">
          <Select
            value={form.linkedTaskNodeIds}
            onChange={(value) =>
              onChange({
                ...form,
                linkedTaskNodeIds: Array.isArray(value) ? (value as string[]) : [],
              })
            }
            multiple
            filter
            showClear
            maxTagCount={2}
            style={{ width: "100%" }}
            placeholder="绑定阶段、子项目或任务后，会同步其负责人和协作者"
            dropdownClassName="pm-dialog-select-dropdown pm-dialog-node-dropdown"
            dropdownStyle={{ maxWidth: 560 }}
            zIndex={1300}
            optionList={taskNodeOptions}
          />
        </Labeled>
        <Labeled label="用途说明">
          <TextArea
            value={form.purpose}
            onChange={(value) => onChange({ ...form, purpose: value })}
            autosize={{ minRows: 2, maxRows: 4 }}
            placeholder="这个群主要讨论什么事项"
          />
        </Labeled>
      </div>
    </Modal>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="pm-dialog-field">
      <Text type="tertiary" size="small" style={{ fontWeight: 600 }}>
        {label}
      </Text>
      {children}
    </label>
  );
}

function AssetLinks({ task }: { task: Pick<Task, "deliveries" | "resources"> }) {
  const resources = (task.resources ?? [])
    .filter((resource) => resource.type !== "other")
    .filter((resource) => resolveFilePreviewUrl(resource))
    .filter((resource, index, list) => {
      const key = resource.fileId ?? resource.url ?? `${resource.source}:${resource.id}`;
      return (
        list.findIndex(
          (item) => (item.fileId ?? item.url ?? `${item.source}:${item.id}`) === key,
        ) === index
      );
    });
  const fallbackDeliveries: TaskResource[] = task.deliveries.map((delivery) => ({
    id: delivery.id,
    title: delivery.fileName ?? delivery.note ?? "交付物",
    type: "delivery",
    source: "delivery",
    url: delivery.url,
    fileId: delivery.fileId,
    driveFileUrl: delivery.driveFileUrl,
    previewUrl: delivery.previewUrl,
    accepted: delivery.accepted,
  }));
  const assets = resources.length ? resources : fallbackDeliveries;

  if (!assets.length) {
    return (
      <Text type="tertiary" size="small">
        -
      </Text>
    );
  }
  return (
    <Space wrap spacing={4}>
      {assets.slice(-4).map((asset) => (
        <a
          key={`${asset.source}-${asset.id}`}
          href={resolveFilePreviewUrl(asset)}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
        >
          <Tag
            color={asset.type === "delivery" || asset.kind === "delivery" ? "green" : "blue"}
            size="small"
          >
            {asset.fileName ?? asset.title}
          </Tag>
        </a>
      ))}
      {assets.length > 4 ? (
        <Text type="tertiary" size="small">
          +{assets.length - 4}
        </Text>
      ) : null}
    </Space>
  );
}
