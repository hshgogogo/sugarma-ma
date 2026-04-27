export type Role = "Admin" | "ProjectOwner" | "TaskOwner";

export type TaskStatus = "todo" | "doing" | "done" | "blocked";

export interface Member {
  id: string;
  name: string;
  avatar: string;
  role: Role;
  department: string;
}

export interface Project {
  id: string;
  name: string;
  code: string;
  ownerId: string;
  status: "active" | "paused" | "archived";
  startDate: string;
  endDate: string;
  description: string;
}

export interface OKR {
  id: string;
  projectId: string;
  objective: string;
  keyResults: { id: string; text: string; progress: number }[];
  quarter: string;
}

export interface Task {
  id: string;
  projectId: string;
  okrId?: string;
  title: string;
  assigneeId: string;
  contactId?: string;
  status: TaskStatus;
  progress: number; // 0-100
  priority: "P0" | "P1" | "P2";
  dueDate: string;
  prdLink?: string;
  kbLink?: string;
  deliveries: Delivery[];
}

export interface Delivery {
  id: string;
  taskId: string;
  submitterId: string;
  url: string;
  note: string;
  submittedAt: string;
  accepted: boolean;
}
