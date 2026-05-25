import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { MeetingRoomAvailabilityBoard } from "@/components/meeting-room-availability-board";
import { OperationOverlay, useOperationLock } from "@/components/operation-overlay";
import { ProgressBar, StatusBadge } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { useCurrentUser } from "@/lib/role-context";
import {
  archiveProject,
  createProject,
  createTask,
  deleteTask,
  fetchAdminTasks,
  fetchMeetingRooms,
  fetchMembers,
  fetchProjects,
  fetchTaskResources,
  importOkrWorkflow,
  purgeProjectDriveFiles,
  resolveFilePreviewUrl,
  syncContacts,
  updateProject,
  updateTask,
} from "@/lib/api";
import { feishuAlert, feishuModal, feishuToast } from "@/lib/feishu-ui";
import { FILM_TEMPLATE_PHASE_OPTIONS } from "@/lib/film-template";
import {
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui";
import {
  IconChevronDown,
  IconChevronRight,
  IconDelete,
  IconDownload,
  IconEdit,
  IconFolderOpen,
  IconPlus,
  IconSync,
} from "@douyinfe/semi-icons";
import { useEffect, useMemo, useState } from "react";
import type {
  MeetingRoomCandidate,
  Member,
  Project,
  Task,
  TaskResource,
  TaskStatus,
  TaskType,
} from "@/lib/types";
import { taskCollaboratorIds } from "@/lib/types";
import type { ColumnProps } from "@douyinfe/semi-ui/lib/es/table/interface";
import {
  dueDateTaskSorters,
  flattenVisibleTaskTree,
  isDescendantTask,
  sortProjectsByEarliestRootTaskDueDate,
} from "@/lib/task-tree";

const { Title, Text } = Typography;

type ProjectRow = Project & {
  owner?: Member;
  tasks: Task[];
  taskCount: number;
  avgProgress: number;
  overdueCount: number;
  archiveCleanupPending?: boolean;
};

type ProjectFormState = {
  id?: string;
  code: string;
  name: string;
  projectType: Project["projectType"];
  templateId: string;
  templatePhaseNumbers: number[];
  ownerId: string;
  teamMemberIds: string[];
  status: Project["status"];
  startDate: string;
  endDate: string;
  description: string;
};

type TaskFormState = {
  id?: string;
  title: string;
  projectId: string;
  parentTaskId?: string;
  assigneeId: string;
  assigneeLocked: boolean;
  hasDeliveries: boolean;
  collaboratorIds: string[];
  taskType: TaskType;
  status: TaskStatus;
  progress: number;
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

type TaskTableRow = Task & {
  __depth: number;
  __childCount: number;
  __doneChildCount: number;
};

type TaskAssetKind = "resource" | "delivery";

type TaskAssetModalState = {
  task: TaskTableRow;
  kind: TaskAssetKind;
  loading: boolean;
  resources: TaskResource[];
  error?: string;
};

export const Route = createFileRoute("/admin")({
  component: AdminWorkbench,
});

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateTimeLocal(minutesFromNow = 0): string {
  const date = new Date(Date.now() + minutesFromNow * 60_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function isOverdue(dueDate: string, status: string): boolean {
  if (status === "done" || status === "archived") return false;
  return new Date(dueDate) < new Date(today());
}

function blankProject(ownerId: string): ProjectFormState {
  const date = today();
  return {
    code: `OKR-${Date.now().toString().slice(-6)}`,
    name: "",
    projectType: "custom",
    templateId: "",
    templatePhaseNumbers: [],
    ownerId,
    teamMemberIds: [ownerId],
    status: "active",
    startDate: date,
    endDate: date,
    description: "",
  };
}

function projectToForm(project: Project): ProjectFormState {
  return {
    id: project.id,
    code: project.code,
    name: project.name,
    projectType: project.projectType ?? "custom",
    templateId: project.templateId ?? "",
    templatePhaseNumbers: [],
    ownerId: project.ownerId,
    teamMemberIds: project.teamMemberIds ?? [project.ownerId],
    status: project.status,
    startDate: project.startDate,
    endDate: project.endDate,
    description: project.description,
  };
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
    taskType: "task",
    status: "pending_confirmation",
    progress: 0,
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
    taskType: task.taskType ?? "task",
    status: task.status,
    progress: task.progress,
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

function statusLabel(value: Project["status"]): string {
  return value === "active" ? "进行中" : value === "paused" ? "已暂停" : "已归档";
}

function projectStatusColor(value: Project["status"]): "green" | "orange" | "grey" {
  return value === "active" ? "green" : value === "paused" ? "orange" : "grey";
}

function AdminWorkbench() {
  const { role, currentUserId, authLoading } = useCurrentUser();
  const [project, setProject] = useState<string>("all");
  const [assignee, setAssignee] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [importingOkr, setImportingOkr] = useState(false);
  const [savingProject, setSavingProject] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [projectForm, setProjectForm] = useState<ProjectFormState | null>(null);
  const [taskForm, setTaskForm] = useState<TaskFormState | null>(null);
  const [assetModal, setAssetModal] = useState<TaskAssetModalState | null>(null);
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Set<string>>(() => new Set());
  const { operation, runOperation } = useOperationLock();

  const memberMap = useMemo(
    () => Object.fromEntries(members.map((member) => [member.id, member])),
    [members],
  );
  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((item) => [item.id, item])),
    [projects],
  );
  const sortedProjects = useMemo(() => sortProjectsByEarliestRootTaskDueDate(projects), [projects]);
  const defaultOwnerId =
    members.find((member) => member.id === currentUserId)?.id ?? members[0]?.id ?? "";
  const defaultProjectId = project !== "all" ? project : (projects[0]?.id ?? "");
  const defaultAssigneeId = assignee !== "all" ? assignee : (members[0]?.id ?? defaultOwnerId);

  async function loadData() {
    const [taskData, projectData, memberData] = await Promise.all([
      fetchAdminTasks(),
      fetchProjects(),
      fetchMembers(),
    ]);
    setTasks(taskData);
    setProjects(projectData);
    setMembers(memberData);
  }

  useEffect(() => {
    if (authLoading) return;
    loadData()
      .catch((err) => feishuToast(err instanceof Error ? err.message : "加载管理数据失败", "error"))
      .finally(() => setLoading(false));
  }, [authLoading]);

  const filtered = useMemo(() => {
    return tasks.filter((task) => {
      if (project !== "all" && task.projectId !== project) return false;
      if (assignee !== "all" && task.assigneeId !== assignee) return false;
      if (status !== "all" && task.status !== status) return false;
      return true;
    });
  }, [project, assignee, status, tasks]);
  const taskRows = useMemo(
    () => flattenVisibleTaskTree(filtered, collapsedTaskIds, dueDateTaskSorters),
    [filtered, collapsedTaskIds],
  );
  const tableRows = useMemo(
    () =>
      taskRows.map((row) => ({
        ...row.task,
        __depth: row.depth,
        __childCount: row.childCount,
        __doneChildCount: row.doneChildCount,
      })),
    [taskRows],
  );

  const stats = useMemo(() => {
    const total = filtered.length;
    const done = filtered.filter((task) => task.status === "done").length;
    const overdue = filtered.filter((task) => isOverdue(task.dueDate, task.status)).length;
    const avg = total
      ? Math.round(filtered.reduce((sum, task) => sum + task.progress, 0) / total)
      : 0;
    return { total, done, overdue, avg };
  }, [filtered]);

  function toggleTaskCollapsed(taskId: string) {
    setCollapsedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  async function refreshWithToast(message?: string) {
    if (message) await feishuToast(message, "success");
    await loadData();
  }

  async function openTaskAssetModal(task: TaskTableRow, kind: TaskAssetKind) {
    setAssetModal({ task, kind, loading: true, resources: [] });
    try {
      const resources = await fetchTaskResources(task.id);
      const filteredResources = filterTaskAssets(resources, kind);
      setAssetModal((current) =>
        current?.task.id === task.id && current.kind === kind
          ? { ...current, loading: false, resources: filteredResources }
          : current,
      );
    } catch (err) {
      setAssetModal((current) =>
        current?.task.id === task.id && current.kind === kind
          ? {
              ...current,
              loading: false,
              error: err instanceof Error ? err.message : "资源加载失败",
            }
          : current,
      );
    }
  }

  async function handleSyncContacts() {
    setSyncingContacts(true);
    const result = await runOperation(
      {
        title: "同步通讯录",
        steps: ["连接飞书通讯录", "读取企业成员", "更新系统成员映射", "刷新管理工作台"],
        failureTitle: "通讯录同步失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "通讯录同步失败"),
      },
      async () => {
        const data = await syncContacts();
        await loadData();
        return data;
      },
    );
    setSyncingContacts(false);
    if (result)
      await feishuAlert(
        "通讯录已同步",
        `已扫描 ${result.scanned} 人，新增 ${result.created ?? 0} 人，更新 ${result.updated} 人。`,
      );
  }

  async function handleImportOkrWorkflow() {
    const confirmed = await feishuModal(
      "同步 OKR工作流测试",
      "会清空本系统当前项目、任务与交付物数据，并从 OKR工作流测试 重新导入；成员映射会保留。源多维表格不会被删除。",
      [{ text: "取消" }, { text: "同步", color: "#1456f0" }],
    );
    if (!confirmed.confirm) return;

    setImportingOkr(true);
    const result = await runOperation(
      {
        title: "同步 OKR 工作流",
        steps: [
          "读取 OKR工作流测试 多维表格",
          "清理旧项目任务数据",
          "导入项目、任务和成员",
          "刷新管理工作台",
        ],
        failureTitle: "导入 OKR 工作流失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "导入 OKR 工作流失败"),
      },
      async () => {
        const data = await importOkrWorkflow();
        await loadData();
        return data;
      },
    );
    setImportingOkr(false);
    if (result) {
      await feishuAlert(
        "OKR 工作流已同步",
        `已导入 ${result.imported.projects} 个项目、${result.imported.tasks} 个任务、${result.imported.members} 位成员。`,
      );
    }
  }

  function openCreateProject() {
    if (!defaultOwnerId) {
      feishuToast("请先同步成员数据", "error");
      return;
    }
    setProjectForm(blankProject(defaultOwnerId));
  }

  function openCreateTask() {
    if (!defaultProjectId || !defaultAssigneeId) {
      feishuToast("请先导入项目和成员数据", "error");
      return;
    }
    setTaskForm(blankTask(defaultProjectId, defaultAssigneeId));
  }

  async function saveProject() {
    if (!projectForm) return;
    if (!projectForm.name.trim() || !projectForm.ownerId) {
      await feishuAlert("无法保存项目", "项目名称和负责人不能为空");
      return;
    }

    setSavingProject(true);
    await runOperation(
      {
        title: projectForm.id ? "保存项目" : "新建项目",
        steps: [
          "校验项目字段与团队成员",
          projectForm.projectType === "film" ? "生成所选影视阶段任务树" : "创建项目资料结构",
          projectForm.projectType === "film" ? "提交云盘与项目总群初始化" : "同步项目群聊",
          "刷新管理工作台",
        ],
        successTitle: projectForm.id ? "项目已保存" : "项目已创建",
        successMessage: projectForm.id
          ? "项目修改已保存。"
          : projectForm.projectType === "film"
            ? "项目已创建，已按所选阶段生成影视任务；云盘、权限和项目总群会在后台继续补齐。"
            : "项目已创建，相关协作配置已同步。",
        failureTitle: projectForm.id ? "保存项目失败" : "新建项目失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "保存项目失败"),
      },
      async () => {
        const payload = {
          code: projectForm.code.trim(),
          name: projectForm.name.trim(),
          projectType: projectForm.projectType,
          templateId:
            projectForm.projectType === "film"
              ? projectForm.templateId || "film.default.v1"
              : undefined,
          templatePhaseNumbers:
            projectForm.projectType === "film" && !projectForm.id
              ? projectForm.templatePhaseNumbers.length
                ? projectForm.templatePhaseNumbers
                : [1]
              : undefined,
          storageLayout: "member_task" as Project["storageLayout"],
          ownerId: projectForm.ownerId,
          teamMemberIds: [...new Set([projectForm.ownerId, ...projectForm.teamMemberIds])],
          status: projectForm.status,
          startDate: projectForm.startDate,
          endDate: projectForm.endDate,
          description: projectForm.description.trim(),
        };
        if (projectForm.id) await updateProject(projectForm.id, payload);
        else await createProject(payload);
        setProjectForm(null);
        await loadData();
      },
    );
    setSavingProject(false);
  }

  async function saveTask() {
    if (!taskForm) return;
    const isMeeting = taskForm.taskType === "meeting";
    const attendees = isMeeting ? meetingAttendeeIds(taskForm) : [];
    if (!taskForm.title.trim() || !taskForm.projectId || (!isMeeting && !taskForm.assigneeId)) {
      await feishuAlert("无法保存任务", "任务标题、所属项目和负责人不能为空");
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
    const successMessage = isMeeting
      ? "会议已保存，飞书日程已同步。"
      : taskForm.id
        ? "任务修改已保存。"
        : "任务已创建，等待负责人确认。";
    const savedTask = await runOperation(
      {
        title: taskForm.id
          ? isMeeting
            ? "保存会议"
            : "保存任务"
          : isMeeting
            ? "新建会议"
            : "新建任务",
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
          "刷新管理工作台",
        ],
        successTitle: taskForm.id
          ? isMeeting
            ? "会议已保存"
            : "任务已保存"
          : isMeeting
            ? "会议已创建"
            : "任务已创建",
        failureTitle: taskForm.id
          ? isMeeting
            ? "保存会议失败"
            : "保存任务失败"
          : isMeeting
            ? "新建会议失败"
            : "新建任务失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "保存任务失败"),
      },
      async () => {
        const isEditingTask = Boolean(taskForm.id);
        const payload = {
          title: taskForm.title.trim(),
          projectId: taskForm.projectId,
          parentTaskId: taskForm.parentTaskId,
          assigneeId: isMeeting ? attendees[0] : taskForm.assigneeId,
          collaboratorIds: isMeeting ? attendees.slice(1) : taskForm.collaboratorIds,
          taskType: taskForm.taskType,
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
        const saved = taskForm.id
          ? await updateTask(taskForm.id, payload)
          : await createTask(payload);
        setTaskForm(null);
        await loadData();
        return saved;
      },
    );
    if (savedTask) {
      if (isMeeting && savedTask.meetingRoomStatus === "error") {
        await feishuToast(
          `会议已创建，但会议室未预约成功：${savedTask.meetingRoomError ?? "请重新选择会议室"}`,
          "warning",
          6000,
        );
      } else if (isMeeting && savedTask.meetingRoomStatus === "pending") {
        await feishuToast("会议已创建，会议室正在等待飞书审批/确认。", "warning", 5000);
      } else {
        await feishuToast(successMessage, "success");
      }
    }
    setSavingTask(false);
  }

  async function handleArchiveProject(item: ProjectRow) {
    const cleanupPending = item.status === "archived" && item.archiveCleanupPending;
    const isPermanentDelete = item.status === "archived" && !cleanupPending;
    const actionTitle = isPermanentDelete
      ? "彻底删除项目"
      : cleanupPending
        ? "完成归档清理"
        : "归档项目";
    const confirmed = await feishuModal(
      actionTitle,
      isPermanentDelete
        ? `确认彻底删除「${item.name}」？项目下所有任务、子任务和交付物记录都会被递归删除；飞书云盘实体文件会保留，避免误删真实交付物。`
        : cleanupPending
          ? `「${item.name}」已经是归档状态，但还有任务或群聊没有退出运行态。现在将递归归档任务并解散群聊。`
          : `确认归档「${item.name}」？归档会递归归档任务并解散群聊；历史资料和交付物会保留。`,
      [{ text: "取消" }, { text: isPermanentDelete ? "彻底删除" : "确认归档", color: "#d83931" }],
    );
    if (!confirmed.confirm) return;
    const result = await runOperation(
      {
        title: actionTitle,
        steps: isPermanentDelete
          ? [
              "确认删除项目",
              "递归删除任务与交付物",
              "解散项目群聊",
              "保留飞书云盘实体文件并刷新工作台",
            ]
          : ["确认归档项目", "递归归档任务树", "解散项目群聊", "停止任务提醒并刷新工作台"],
        failureTitle: isPermanentDelete ? "彻底删除项目失败" : "归档项目失败",
        failureMessage: (err) =>
          err instanceof Error
            ? err.message
            : isPermanentDelete
              ? "彻底删除项目失败"
              : "归档项目失败",
      },
      async () => {
        const data = await archiveProject(item.id);
        await loadData();
        return data;
      },
    );
    if (result) {
      await feishuAlert(
        result.action === "deleted" ? "项目已彻底删除" : "项目已归档",
        result.action === "deleted"
          ? `已清理 ${result.deleted.tasks} 个任务；飞书云盘实体文件未自动删除，如需物理删除请先使用“删除云盘文件”高危操作。`
          : `已归档 ${result.archived.tasks} 个任务，并处理项目群聊。再次点击删除可彻底删除。`,
      );
    }
  }

  async function handlePurgeProjectDriveFiles(item: ProjectRow) {
    if (!item.driveFolderToken) {
      await feishuAlert("无法删除云盘文件", "当前项目没有绑定飞书云盘项目文件夹。");
      return;
    }
    const first = await feishuModal(
      "删除云盘文件",
      `这是高危操作：将彻底删除「${item.name}」在飞书云盘中的项目文件夹及其下资料/交付文件，删除后不可恢复。普通项目删除不会自动执行这一步。`,
      [{ text: "取消" }, { text: "继续", color: "#d83931" }],
    );
    if (!first.confirm) return;

    const second = await feishuModal(
      "二次确认",
      `再次确认彻底删除「${item.name}」的飞书云盘实体文件？系统会同时清理文件索引和交付记录，但项目与任务业务记录仍保留。`,
      [{ text: "取消" }, { text: "确认删除云盘文件", color: "#d83931" }],
    );
    if (!second.confirm) return;

    const result = await runOperation(
      {
        title: "删除云盘文件",
        steps: [
          "校验管理员权限",
          "调用飞书 Drive 删除项目文件夹",
          "清理文件索引与交付记录",
          "刷新管理工作台",
        ],
        failureTitle: "删除云盘文件失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "删除云盘文件失败"),
      },
      async () => {
        const data = await purgeProjectDriveFiles(item.id, item.name);
        await loadData();
        return data;
      },
    );
    if (result) {
      await feishuAlert(
        "云盘文件删除已提交",
        `已处理 ${result.cleared.tasks} 个任务节点、${result.cleared.deliveries} 条交付记录、${result.cleared.fileIndexes} 条文件索引。`,
      );
    }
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
        steps: ["确认任务树范围", "递归删除子任务", "清理交付记录", "刷新管理工作台"],
        successTitle: "任务已删除",
        successMessage: `「${task.title}」及其子任务已删除。`,
        failureTitle: "删除任务失败",
        failureMessage: (err) => (err instanceof Error ? err.message : "删除任务失败"),
      },
      async () => {
        await deleteTask(task.id);
        await loadData();
      },
    );
  }

  function handleExport() {
    const taskById = new Map(tasks.map((task) => [task.id, task]));
    const header = ["任务", "父任务", "所属项目", "负责人", "状态", "进度", "截止时间"];
    const rows = tableRows.map((task) => [
      task.title,
      task.parentTaskId ? (taskById.get(task.parentTaskId)?.title ?? task.parentTaskId) : "",
      projectMap[task.projectId]?.name ?? task.projectId,
      memberMap[task.assigneeId]?.name ?? task.assigneeId,
      task.status,
      `${task.progress}%`,
      task.dueDate,
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `okr-tasks-${today()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    feishuToast(`已导出 ${filtered.length} 条任务`, "success");
  }

  if (role !== "Admin") {
    return (
      <AppShell>
        <div style={{ padding: 48, textAlign: "center" }}>
          <Empty description="此页面仅管理员可访问" />
        </div>
      </AppShell>
    );
  }

  const projectColumns: ColumnProps<ProjectRow>[] = [
    {
      key: "project",
      title: "项目",
      dataIndex: "id",
      render: (_: string, item: ProjectRow) => (
        <Link
          to="/projects/$projectId"
          params={{ projectId: item.id }}
          style={{ color: "var(--semi-color-text-0)" }}
        >
          <Text type="tertiary" size="small" style={{ fontFamily: "monospace", marginRight: 6 }}>
            {item.code}
          </Text>
          {item.name}
        </Link>
      ),
    },
    {
      key: "owner",
      title: "负责人",
      dataIndex: "ownerId",
      render: (ownerId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={ownerId} size="small" />
          <Text size="small">{memberMap[ownerId]?.name ?? ownerId}</Text>
        </div>
      ),
    },
    {
      key: "taskCount",
      title: "任务数",
      dataIndex: "taskCount",
      render: (count: number) => (
        <Text size="small" style={{ fontVariantNumeric: "tabular-nums" }}>
          {count}
        </Text>
      ),
    },
    {
      key: "overdueCount",
      title: "逾期",
      dataIndex: "overdueCount",
      render: (count: number) =>
        count > 0 ? (
          <Text size="small" style={{ color: "var(--semi-color-danger)", fontWeight: 600 }}>
            {count}
          </Text>
        ) : (
          <Text type="tertiary" size="small">
            0
          </Text>
        ),
    },
    {
      key: "avgProgress",
      title: "进度",
      dataIndex: "avgProgress",
      render: (avg: number) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <ProgressBar value={avg} />
          <Text
            size="small"
            style={{ fontVariantNumeric: "tabular-nums", width: 32, textAlign: "right" }}
          >
            {avg}%
          </Text>
        </div>
      ),
    },
    {
      key: "projectStatus",
      title: "状态",
      dataIndex: "status",
      render: (value: Project["status"]) => (
        <Tag color={projectStatusColor(value)} size="small">
          {statusLabel(value)}
        </Tag>
      ),
    },
    {
      key: "projectActions",
      title: "",
      dataIndex: "id",
      width: 144,
      render: (_: string, item: ProjectRow) => {
        const deleteLabel =
          item.status === "archived" && !item.archiveCleanupPending
            ? "彻底删除项目"
            : item.status === "archived"
              ? "完成归档清理"
              : "归档项目";
        return (
          <Space>
            <Button
              icon={<IconEdit />}
              theme="borderless"
              size="small"
              onClick={() => setProjectForm(projectToForm(item))}
            />
            <Button
              icon={<IconDelete />}
              theme="borderless"
              size="small"
              type="danger"
              title={deleteLabel}
              aria-label={deleteLabel}
              onClick={() => handleArchiveProject(item)}
            />
            <Button
              icon={<IconFolderOpen />}
              theme="borderless"
              size="small"
              type="danger"
              disabled={!item.driveFolderToken}
              title={item.driveFolderToken ? "删除云盘文件" : "没有云盘文件夹"}
              aria-label="删除云盘文件"
              onClick={() => handlePurgeProjectDriveFiles(item)}
            />
          </Space>
        );
      },
    },
  ];

  const taskColumns: ColumnProps<TaskTableRow>[] = [
    {
      key: "taskTitle",
      title: "任务",
      dataIndex: "title",
      render: (_: string, task: TaskTableRow) => (
        <div
          style={{ display: "flex", alignItems: "center", gap: 6, paddingLeft: task.__depth * 22 }}
        >
          {task.__childCount > 0 ? (
            <Button
              icon={collapsedTaskIds.has(task.id) ? <IconChevronRight /> : <IconChevronDown />}
              theme="borderless"
              type="tertiary"
              size="small"
              aria-label={collapsedTaskIds.has(task.id) ? "展开子任务" : "收起子任务"}
              onClick={(event) => {
                event.stopPropagation();
                toggleTaskCollapsed(task.id);
              }}
              style={{ width: 20, height: 20, minWidth: 20, padding: 0 }}
            />
          ) : (
            <span style={{ width: 20, flexShrink: 0 }} />
          )}
          {task.__depth ? (
            <Text type="tertiary" size="small">
              └
            </Text>
          ) : null}
          <Text style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {task.title}
          </Text>
          {task.__childCount > 0 && (
            <Tag size="small" color="blue">
              子任务 {task.__doneChildCount}/{task.__childCount}
            </Tag>
          )}
          {task.taskType === "meeting" ? (
            <span title={task.meetingRoomError}>
              <Tag
                size="small"
                color={
                  task.meetingRoomStatus === "error"
                    ? "red"
                    : task.meetingRoomStatus === "reserved"
                      ? "green"
                      : "orange"
                }
              >
                {task.meetingRoomStatus === "error"
                  ? "会议室未预约"
                  : task.meetingRoomStatus === "reserved"
                    ? task.meetingRoomName || "线上会议"
                    : task.meetingRoomStatus === "pending"
                      ? "会议室待审批"
                      : task.meetingRoomName
                        ? "会议室待确认"
                        : "线上会议"}
              </Tag>
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "taskProject",
      title: "所属项目",
      dataIndex: "projectId",
      render: (projectId: string) => (
        <Text type="tertiary" size="small">
          {projectMap[projectId]?.name ?? projectId}
        </Text>
      ),
    },
    {
      key: "taskAssignee",
      title: "负责人",
      dataIndex: "assigneeId",
      render: (assigneeId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={assigneeId} size="small" />
          <Text size="small">{memberMap[assigneeId]?.name ?? assigneeId}</Text>
        </div>
      ),
    },
    {
      key: "taskDueDate",
      title: "截止",
      dataIndex: "dueDate",
      render: (dueDate: string, task: TaskTableRow) => {
        const overdue = isOverdue(dueDate, task.status);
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
      key: "taskProgress",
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
      key: "taskStatus",
      title: "状态",
      dataIndex: "status",
      render: (taskStatus: string, task: TaskTableRow) => (
        <StatusBadge
          status={taskStatus as TaskStatus}
          overdue={isOverdue(task.dueDate, task.status)}
        />
      ),
    },
    {
      key: "taskResources",
      title: "资料",
      dataIndex: "id",
      width: 96,
      render: (_: string, task: TaskTableRow) => (
        <Button
          size="small"
          theme="borderless"
          onClick={(event) => {
            event.stopPropagation();
            openTaskAssetModal(task, "resource");
          }}
        >
          查看资料
        </Button>
      ),
    },
    {
      key: "taskDeliveries",
      title: "交付物",
      dataIndex: "deliveries",
      width: 128,
      render: (_: Task["deliveries"], task: TaskTableRow) => (
        <Button
          size="small"
          theme="borderless"
          onClick={(event) => {
            event.stopPropagation();
            openTaskAssetModal(task, "delivery");
          }}
        >
          查看交付物{task.deliveries.length ? ` ${task.deliveries.length}` : ""}
        </Button>
      ),
    },
    {
      key: "taskActions",
      title: "",
      dataIndex: "id",
      width: 112,
      render: (_: string, task: TaskTableRow) => (
        <Space>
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
  ];

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1600, display: "flex", flexDirection: "column", gap: 16 }}
      >
        <header
          style={{
            position: "sticky",
            top: 0,
            zIndex: 80,
            margin: "-24px -24px 0",
            padding: "20px 24px 12px",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 16,
            background: "var(--semi-color-bg-0)",
            borderBottom: "1px solid var(--semi-color-border)",
            boxShadow: "0 4px 12px rgba(31, 35, 41, 0.04)",
          }}
        >
          <div>
            <Title heading={4} style={{ margin: 0 }}>
              管理员工作台
            </Title>
            <Text type="tertiary" size="small">
              纵览全部项目与任务，支持批量编辑、下达、归档与彻底删除
            </Text>
          </div>
          <Space wrap>
            <Button icon={<IconSync />} loading={importingOkr} onClick={handleImportOkrWorkflow}>
              同步 OKR工作流测试
            </Button>
            <Button loading={syncingContacts} onClick={handleSyncContacts}>
              同步通讯录
            </Button>
            <Button icon={<IconDownload />} onClick={handleExport}>
              导出
            </Button>
            <Button icon={<IconPlus />} onClick={openCreateTask}>
              新建任务
            </Button>
            <Button icon={<IconPlus />} theme="solid" type="primary" onClick={openCreateProject}>
              新建项目
            </Button>
          </Space>
        </header>

        {loading ? (
          <Spin />
        ) : (
          <>
            <div
              style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}
            >
              <KPI label="任务总数" value={stats.total} />
              <KPI label="已完成" value={stats.done} accent="done" />
              <KPI label="已逾期" value={stats.overdue} accent="overdue" />
              <KPI label="平均进度" value={`${stats.avg}%`} accent="primary" />
            </div>

            <Card title="所有项目进度" style={{ borderRadius: 8 }}>
              <Table
                columns={projectColumns}
                dataSource={sortedProjects}
                rowKey="id"
                pagination={false}
                size="small"
              />
            </Card>

            <Card
              title="全部任务"
              style={{ borderRadius: 8 }}
              headerExtraContent={
                <Space>
                  <Select
                    value={project}
                    onChange={(value) => setProject(value as string)}
                    style={{ width: 140 }}
                    filter
                    optionList={[
                      { value: "all", label: "全部项目" },
                      ...sortedProjects.map((item) => ({ value: item.id, label: item.name })),
                    ]}
                  />
                  <Select
                    value={assignee}
                    onChange={(value) => setAssignee(value as string)}
                    style={{ width: 140 }}
                    filter
                    optionList={[
                      { value: "all", label: "全部负责人" },
                      ...members.map((member) => ({ value: member.id, label: member.name })),
                    ]}
                  />
                  <Select
                    value={status}
                    onChange={(value) => setStatus(value as string)}
                    style={{ width: 120 }}
                    optionList={[
                      { value: "all", label: "全部状态" },
                      { value: "pending_confirmation", label: "待确认" },
                      { value: "todo", label: "待开始" },
                      { value: "doing", label: "进行中" },
                      { value: "blocked", label: "阻塞" },
                      { value: "done", label: "已完成" },
                    ]}
                  />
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
          </>
        )}
      </div>

      <ProjectModal
        form={projectForm}
        members={members}
        saving={savingProject}
        onChange={setProjectForm}
        onCancel={() => setProjectForm(null)}
        onSave={saveProject}
      />
      <TaskModal
        form={taskForm}
        projects={projects}
        members={members}
        tasks={tasks}
        saving={savingTask}
        onChange={setTaskForm}
        onCancel={() => setTaskForm(null)}
        onSave={saveTask}
      />
      <OperationOverlay operation={operation} />
      <TaskAssetModal
        state={assetModal}
        memberMap={memberMap}
        onClose={() => setAssetModal(null)}
      />
    </AppShell>
  );
}

function ProjectModal({
  form,
  members,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  form: ProjectFormState | null;
  members: Member[];
  saving: boolean;
  onChange: (form: ProjectFormState | null) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (!form) return null;
  return (
    <Modal
      title={form.id ? "编辑项目" : "新建项目"}
      visible
      onCancel={onCancel}
      onOk={onSave}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      centered
      className="pm-dialog-modal"
      width="min(520px, calc(100vw - 24px))"
      style={{ maxWidth: "calc(100vw - 24px)" }}
    >
      <div className="pm-dialog-form">
        <Labeled label="项目名称">
          <Input
            value={form.name}
            onChange={(value) => onChange({ ...form, name: value })}
            placeholder="输入项目名称"
          />
        </Labeled>
        <Labeled label="项目编码">
          <Input
            value={form.code}
            onChange={(value) => onChange({ ...form, code: value })}
            placeholder="OKR-001"
          />
        </Labeled>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Labeled label="项目类型">
            <Select
              value={form.projectType ?? "custom"}
              onChange={(value) => {
                const projectType = value as Project["projectType"];
                onChange({
                  ...form,
                  projectType,
                  templateId: projectType === "film" ? "film.default.v1" : "",
                  templatePhaseNumbers: projectType === "film" ? [1] : [],
                });
              }}
              style={{ width: "100%" }}
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
              zIndex={1300}
              optionList={[
                { value: "custom", label: "普通项目" },
                { value: "film", label: "影视项目" },
              ]}
            />
          </Labeled>
          <Labeled label="项目模板">
            <Select
              value={form.projectType === "film" ? form.templateId || "film.default.v1" : ""}
              disabled={form.projectType !== "film"}
              onChange={(value) => onChange({ ...form, templateId: value as string })}
              style={{ width: "100%" }}
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
              zIndex={1300}
              optionList={[
                { value: "", label: "无模板" },
                { value: "film.default.v1", label: "影视项目标准模板" },
              ]}
            />
          </Labeled>
        </div>
        {form.projectType === "film" && !form.id ? (
          <Labeled label="初始启用阶段">
            <Select
              value={form.templatePhaseNumbers}
              onChange={(value) =>
                onChange({
                  ...form,
                  templatePhaseNumbers: Array.isArray(value) ? (value as number[]).map(Number) : [],
                })
              }
              multiple
              filter
              maxTagCount={2}
              style={{ width: "100%" }}
              dropdownClassName="pm-dialog-select-dropdown"
              dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
              zIndex={1300}
              placeholder="默认先启用前期开发阶段，后续可在项目内追加阶段"
              optionList={FILM_TEMPLATE_PHASE_OPTIONS.map((phase) => ({
                value: phase.value,
                label: phase.label,
              }))}
            />
            <Text type="tertiary" size="small">
              建议先选择当前阶段，未来进入新阶段时再从项目看板追加。
            </Text>
          </Labeled>
        ) : null}
        <Labeled label="负责人">
          <Select
            value={form.ownerId}
            onChange={(value) => {
              const ownerId = value as string;
              onChange({
                ...form,
                ownerId,
                teamMemberIds: [...new Set([ownerId, ...form.teamMemberIds])],
              });
            }}
            filter
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
            zIndex={1300}
            optionList={members.map((member) => ({ value: member.id, label: member.name }))}
          />
        </Labeled>
        <Labeled label="团队成员">
          <Select
            value={form.teamMemberIds}
            onChange={(value) => {
              const selected = Array.isArray(value) ? (value as string[]) : [];
              onChange({ ...form, teamMemberIds: [...new Set([form.ownerId, ...selected])] });
            }}
            multiple
            filter
            maxTagCount={3}
            style={{ width: "100%" }}
            placeholder="选择项目团队成员，可多选"
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
            zIndex={1300}
            optionList={members.map((member) => ({ value: member.id, label: member.name }))}
          />
        </Labeled>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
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
              value={form.endDate}
              onChange={(value) => onChange({ ...form, endDate: value })}
            />
          </Labeled>
        </div>
        <Labeled label="状态">
          <Select
            value={form.status}
            onChange={(value) => onChange({ ...form, status: value as Project["status"] })}
            style={{ width: "100%" }}
            dropdownClassName="pm-dialog-select-dropdown"
            dropdownStyle={{ maxWidth: 496, maxHeight: 240, overflow: "auto" }}
            zIndex={1300}
            optionList={[
              { value: "active", label: "进行中" },
              { value: "paused", label: "已暂停" },
              { value: "archived", label: "已归档" },
            ]}
          />
        </Labeled>
        <Labeled label="项目描述">
          <TextArea
            value={form.description}
            onChange={(value) => onChange({ ...form, description: value })}
            placeholder="输入项目目标或说明"
            autosize={{ minRows: 3, maxRows: 5 }}
          />
        </Labeled>
      </div>
    </Modal>
  );
}

function TaskModal({
  form,
  projects,
  members,
  tasks,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  form: TaskFormState | null;
  projects: ProjectRow[];
  members: Member[];
  tasks: Task[];
  saving: boolean;
  onChange: (form: TaskFormState | null) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const formTaskType = form?.taskType;
  const formMeetingStartAt = form?.meetingStartAt;
  const formMeetingEndAt = form?.meetingEndAt;
  const [meetingRooms, setMeetingRooms] = useState<MeetingRoomCandidate[]>([]);
  const [meetingRoomsLoading, setMeetingRoomsLoading] = useState(false);
  const [meetingRoomsError, setMeetingRoomsError] = useState<string | null>(null);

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
          if (cancelled) return;
          setMeetingRooms(rooms);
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
  const selectedProject = projects.find((item) => item.id === form.projectId);
  const teamMemberIds = new Set(
    [selectedProject?.ownerId, ...(selectedProject?.teamMemberIds ?? [])].filter(Boolean),
  );
  const assignableMembers = selectedProject
    ? members.filter((member) => teamMemberIds.has(member.id))
    : members;
  const parentOptions = tasks
    .filter(
      (task) =>
        task.projectId === form.projectId &&
        task.id !== form.id &&
        (!form.id || !isDescendantTask(form.id, task.id, tasks)),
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
      title={form.id ? "编辑任务" : "新建任务"}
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
            optionList={[
              { value: "task", label: "普通任务" },
              { value: "meeting", label: "会议" },
            ]}
          />
        </Labeled>
        <Labeled label="所属项目">
          <Select
            value={form.projectId}
            onChange={(value) => {
              const nextProjectId = value as string;
              const nextProject = projects.find((item) => item.id === nextProjectId);
              const nextIds = new Set(
                [nextProject?.ownerId, ...(nextProject?.teamMemberIds ?? [])].filter(Boolean),
              );
              const nextMembers = nextProject
                ? members.filter((member) => nextIds.has(member.id))
                : members;
              onChange({
                ...form,
                projectId: nextProjectId,
                parentTaskId: undefined,
                assigneeId: nextMembers.some((member) => member.id === form.assigneeId)
                  ? form.assigneeId
                  : (nextMembers[0]?.id ?? form.assigneeId),
                collaboratorIds: form.collaboratorIds.filter((id) =>
                  nextMembers.some((member) => member.id === id),
                ),
              });
            }}
            filter
            style={{ width: "100%" }}
            optionList={projects.map((item) => ({ value: item.id, label: item.name }))}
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
            optionList={parentOptions}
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
              optionList={assignableMembers.map((member) => ({
                value: member.id,
                label: member.name,
              }))}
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
                  optionList={assignableMembers.map((member) => ({
                    value: member.id,
                    label: member.name,
                  }))}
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
                  style={{ width: "100%" }}
                  placeholder="可选择多个协作者"
                  optionList={assignableMembers.map((member) => ({
                    value: member.id,
                    label: member.name,
                  }))}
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
                  optionList={
                    isEditing ? statusOptions : [{ value: "pending_confirmation", label: "待确认" }]
                  }
                />
              </Labeled>
            </div>
            <div className="pm-dialog-grid">
              <Labeled label="截止时间">
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(value) => onChange({ ...form, dueDate: value })}
                />
              </Labeled>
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

function filterTaskAssets(resources: TaskResource[], kind: TaskAssetKind): TaskResource[] {
  return resources.filter((resource) => {
    const isDelivery =
      resource.type === "delivery" ||
      resource.kind === "delivery" ||
      resource.source === "delivery";
    if (kind === "delivery") return isDelivery;
    if (isDelivery) return false;
    if (!assetUrl(resource)) return false;
    if (resource.id.includes(":delivery-requirement")) return false;
    if (resource.id.includes(":drive-deliveries")) return false;
    if (resource.id.includes(":calendar-event")) return false;
    return true;
  });
}

function assetUrl(resource: TaskResource): string | undefined {
  return resolveFilePreviewUrl(resource);
}

function assetName(resource: TaskResource): string {
  return resource.fileName || resource.title || "未命名文件";
}

function assetTypeLabel(resource: TaskResource): string {
  if (resource.type === "delivery" || resource.kind === "delivery") return "交付物";
  if (resource.type === "resource") return "资料";
  if (resource.type === "prd") return "需求文档";
  if (resource.type === "knowledge") return "资料链接";
  if (resource.type === "doc") return "飞书文档";
  if (resource.type === "wiki") return "知识库";
  return "链接";
}

function formatFileSize(size?: number): string {
  if (!size || !Number.isFinite(size)) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function TaskAssetModal({
  state,
  memberMap,
  onClose,
}: {
  state: TaskAssetModalState | null;
  memberMap: Record<string, Member>;
  onClose: () => void;
}) {
  if (!state) return null;
  const title = `${state.task.title} · ${state.kind === "delivery" ? "交付物" : "资料"}`;
  return (
    <Modal
      title={title}
      visible
      onCancel={onClose}
      footer={null}
      centered
      className="pm-dialog-modal"
      width="min(760px, calc(100vw - 24px))"
      style={{ maxWidth: "calc(100vw - 24px)" }}
    >
      <Spin spinning={state.loading}>
        {state.error ? (
          <Empty description={state.error} />
        ) : state.resources.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {state.resources.map((resource) => {
              const url = assetUrl(resource);
              const uploader = resource.uploadedBy
                ? (memberMap[resource.uploadedBy]?.name ?? resource.uploadedBy)
                : "";
              const meta = [
                assetTypeLabel(resource),
                uploader ? `上传人：${uploader}` : "",
                resource.uploadedAt || resource.submittedAt || "",
                formatFileSize(resource.fileSize),
                resource.permissionStatus === "error" ? "权限同步异常" : "",
              ].filter(Boolean);
              return (
                <div
                  key={resource.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    gap: 12,
                    alignItems: "center",
                    padding: "10px 0",
                    borderBottom: "1px solid var(--semi-color-border)",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <Text strong ellipsis={{ showTooltip: true }}>
                      {assetName(resource)}
                    </Text>
                    <div style={{ marginTop: 4 }}>
                      <Text type="tertiary" size="small" ellipsis={{ showTooltip: true }}>
                        {meta.join(" · ")}
                      </Text>
                    </div>
                  </div>
                  <Button
                    size="small"
                    type="primary"
                    theme="borderless"
                    disabled={!url}
                    onClick={() => {
                      if (url) window.open(url, "_blank", "noopener,noreferrer");
                    }}
                  >
                    打开预览
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty description={state.kind === "delivery" ? "暂无交付物" : "暂无资料"} />
        )}
      </Spin>
    </Modal>
  );
}

function KPI({
  label,
  value,
  accent,
}: {
  label: string;
  value: number | string;
  accent?: "primary" | "done" | "overdue";
}) {
  const color =
    accent === "primary"
      ? "var(--semi-color-primary)"
      : accent === "done"
        ? "var(--semi-color-success)"
        : accent === "overdue"
          ? "var(--semi-color-danger)"
          : "var(--semi-color-text-0)";
  return (
    <Card bodyStyle={{ padding: "12px 16px" }} style={{ borderRadius: 8 }}>
      <Text type="tertiary" size="small">
        {label}
      </Text>
      <div
        style={{
          marginTop: 4,
          fontSize: 28,
          fontWeight: 600,
          color,
          fontVariantNumeric: "tabular-nums",
          letterSpacing: 0,
        }}
      >
        {value}
      </div>
    </Card>
  );
}
