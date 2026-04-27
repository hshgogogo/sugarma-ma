import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import type { Role } from "./types";
import { members } from "./mock";
import { configJsSdk, feishuLogin, isFeishuEnv, type FeishuUser } from "./feishu";

interface RoleCtx {
  currentUserId: string;
  setCurrentUserId: (id: string) => void;
  role: Role;
  feishuUser: FeishuUser | null;
  isFeishu: boolean;
  authLoading: boolean;
}

const Ctx = createContext<RoleCtx | null>(null);

export function RoleProvider({ children }: { children: ReactNode }) {
  const [currentUserId, setCurrentUserId] = useState("u1");
  const [feishuUser, setFeishuUser] = useState<FeishuUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const isFeishu = isFeishuEnv();

  useEffect(() => {
    if (!isFeishu) {
      setAuthLoading(false);
      return;
    }

    let cancelled = false;

    configJsSdk().then((ok) => {
      if (cancelled) return;
      if (!ok) {
        setAuthLoading(false);
        return;
      }

      feishuLogin().then((user) => {
        if (cancelled) return;
        if (user) {
          setFeishuUser(user);
        }
        setAuthLoading(false);
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isFeishu]);

  const role = feishuUser
    ? mapFeishuUserToRole(feishuUser)
    : members.find((m) => m.id === currentUserId)?.role ?? "TaskOwner";

  return (
    <Ctx.Provider value={{ currentUserId, setCurrentUserId, role, feishuUser, isFeishu, authLoading }}>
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
