import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import type { Role, Member } from "./types";
import { configJsSdk, feishuLogin, isFeishuEnv, type FeishuUser } from "./feishu";
import { fetchMe } from "./api";

interface RoleCtx {
  currentUserId: string;
  setCurrentUserId: (id: string) => void;
  role: Role;
  members: Member[];
  feishuUser: FeishuUser | null;
  isFeishu: boolean;
  authLoading: boolean;
}

const Ctx = createContext<RoleCtx | null>(null);

function membersWithCurrentRole(members: Member[] | undefined, id: string, role: Role): Member[] {
  if (!members) return [];
  return members.map((member) => (member.id === id ? { ...member, role } : member));
}

export function RoleProvider({ children }: { children: ReactNode }) {
  const [currentUserId, setCurrentUserId] = useState("u1");
  const [members, setMembers] = useState<Member[]>([]);
  const [feishuUser, setFeishuUser] = useState<FeishuUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const isFeishu = isFeishuEnv();

  useEffect(() => {
    fetchMe()
      .then((data) => {
        const role = data.role as Role;
        setCurrentUserId(data.id);
        if (data.members) setMembers(membersWithCurrentRole(data.members, data.id, role));
      })
      .catch(() => {})
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    if (!isFeishu) {
      return;
    }

    let cancelled = false;

    configJsSdk().then((ok) => {
      if (cancelled) return;
      if (!ok) return;

      feishuLogin().then((user) => {
        if (cancelled) return;
        if (user) {
          setFeishuUser(user);
        }
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isFeishu]);

  const currentMember = members.find((m) => m.id === currentUserId) ?? null;
  const role = feishuUser
    ? mapFeishuUserToRole(feishuUser)
    : currentMember?.role ?? "TaskOwner";

  return (
    <Ctx.Provider value={{ currentUserId, setCurrentUserId, role, members, feishuUser, isFeishu, authLoading }}>
      {children}
    </Ctx.Provider>
  );
}

function mapFeishuUserToRole(_user: FeishuUser): Role {
  return "Admin" as Role;
}

export function useCurrentUser() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCurrentUser must be used within RoleProvider");
  return ctx;
}
