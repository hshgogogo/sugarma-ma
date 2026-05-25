import type { Task, Project, Member, OKR, MeetingRoomAvailabilityBoard } from "./types";

const BASE =
  import.meta.env.VITE_API_BASE ||
  (typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://localhost:4000/api"
    : "/api");

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!json.success) throw new Error(json.error ?? "API error");
  return json.data as T;
}

export function fetchDashboard() {
  return fetchJson<{ stats: { total: number; done: number; doing: number; overdue: number }; tasks: Task[] }>("/dashboard/personal");
}

export function fetchProjects() {
  return fetchJson<(Project & { owner: Member; tasks: Task[]; taskCount: number; avgProgress: number; overdueCount: number })[]>("/projects");
}

export function fetchProject(id: string) {
  return fetchJson<Project & { owner: Member; avgProgress: number; tasks: Task[]; okrs: OKR[] }>(`/projects/${id}`);
}

export function updateProject(id: string, updates: Partial<Project>) {
  return fetchJson<Project>(`/projects/${id}`, { method: "PATCH", body: JSON.stringify(updates) });
}

export function fetchTasks() {
  return fetchJson<Task[]>("/tasks");
}

export function fetchTask(id: string) {
  return fetchJson<Task>(`/tasks/${id}`);
}

export function createTask(task: Partial<Task> & { title: string; projectId: string; assigneeId: string }) {
  return fetchJson<Task>("/tasks", { method: "POST", body: JSON.stringify(task) });
}

export function updateTask(id: string, updates: Partial<Task>) {
  return fetchJson<Task>(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(updates) });
}

export function deleteTask(id: string) {
  return fetchJson<void>(`/tasks/${id}`, { method: "DELETE" });
}

export function submitDelivery(taskId: string, url: string, note: string) {
  return fetchJson<Task>(`/tasks/${taskId}/deliveries`, { method: "POST", body: JSON.stringify({ url, note }) });
}

export function fetchMe() {
  return fetchJson<{ id: string; name: string; role: string; members: Member[] }>("/me");
}

export interface FetchMeetingRoomScheduleParams {
  date: string;
  query?: string;
  forceRefresh?: boolean;
}

export function fetchMeetingRoomSchedule({
  date,
  query,
  forceRefresh,
}: FetchMeetingRoomScheduleParams) {
  const params = new URLSearchParams({ date });
  if (query?.trim()) params.set("query", query.trim());
  if (forceRefresh) params.set("forceRefresh", "true");
  return fetchJson<MeetingRoomAvailabilityBoard>(
    `/feishu/meeting-room-schedule?${params.toString()}`,
  );
}

export function fetchAdminTasks() {
  return fetchJson<Task[]>("/admin/tasks");
}

export function fetchMembers() {
  return fetchJson<Member[]>("/admin/members");
}
