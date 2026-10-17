"use client";

import { Password } from "@/components/icons";
import { IdpSignInList } from "@/components/auth/idp-sign-in-list";
import { DesktopPolicyAlert } from "./login-options";
import type { LoginPage } from "./use-login-page";

/** OAuth-only mode with several servers: one button per identity provider. */
export function LoginIdpCard({ page }: { page: LoginPage }) {
  const { clearError, handleIdpSelect, idpFailed, idpPending, inputRef, jmapServers, lastIdp, passwordFallbackAvailable, setPasswordFallbackMode, t } = page;
  return (
    <div className="space-y-4">
      <DesktopPolicyAlert page={page} />
      <IdpSignInList
        servers={jmapServers}
        primaryId={lastIdp && jmapServers.some((s) => s.id === lastIdp) ? lastIdp : null}
        pendingId={idpPending}
        failedId={idpFailed}
        onSelect={(server) => void handleIdpSelect(server)}
      />
      {passwordFallbackAvailable && (
        <button
          type="button"
          onClick={() => {
            clearError();
            setPasswordFallbackMode(true);
            setTimeout(() => inputRef.current?.focus(), 50);
          }}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <Password className="w-3.5 h-3.5" />
          {t("password_toggle")}
        </button>
      )}
    </div>
  );
}
