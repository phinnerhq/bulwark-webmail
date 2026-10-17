"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readLastIdp, rememberLastIdp } from "@/components/auth/idp-sign-in-list";
import { type PublicJmapServerEntry } from "@/lib/admin/jmap-servers";
import { clearProviderLeft, markProviderLeft } from "@/lib/auth/parked-sign-in";
import { providerSignOutBeforeSignIn } from "@/stores/auth/slot-credentials";
import type { LoginTarget } from "./use-login-target";
import type { LoginConfig } from "./use-login-config";
import type { LoginServerState } from "./use-login-server-state";
import type { LoginFormState } from "./use-login-form-state";
import type { LoginServerSso } from "./use-login-server-sso";
import type { LoginSsoTriggers } from "./use-login-sso-triggers";

/** The list of identity providers (OAUTH_ONLY with several servers): the one chosen last, the one starting, and the one that could not. Also carries on the sign-in, here or for another account, that waited on the provider's sign-out. */
export function useLoginIdpList(page: LoginTarget & LoginConfig & LoginServerState & LoginFormState & LoginServerSso & LoginSsoTriggers) {
  const { configLoading, handleOAuthLoginRef, isAddAccountMode, jmapServers, oauthMetadata, resumeServerId, showIdpList, startServerSideSso } = page;
  // Read before the list first paints, so the remembered button does not fade
  // into the primary style. The server only ever renders the loading state.
  const [lastIdp] = useState(readLastIdp);
  const [idpPending, setIdpPending] = useState<string | null>(null);
  const [idpFailed, setIdpFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!showIdpList) return;
    // Back from the provider through the back/forward cache: the page comes
    // back as it was left, with the chosen button still spinning.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setIdpPending(null);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [showIdpList]);

  const handleIdpSelect = useCallback(async (server: PublicJmapServerEntry, resumed = false) => {
    setIdpFailed(null);
    setIdpPending(server.id);
    if (!resumed) {
      // The browser may still hold the provider session of whoever signed in
      // last; switching provider is a different person, whom it would refuse.
      const last = readLastIdp();
      rememberLastIdp(server.id);
      const providerSignOut = await providerSignOutBeforeSignIn(window.location.href, server.id, last !== server.id ? last : null);
      if (providerSignOut) {
        markProviderLeft(server.id);
        window.location.href = providerSignOut;
        return;
      }
    }
    clearProviderLeft();
    if (!(await startServerSideSso(server.id))) {
      setIdpPending(null);
      setIdpFailed(server.id);
    }
  }, [startServerSideSso]);

  const resumeFor = useRef(resumeServerId);
  const resumedAfterProviderSignOut = useRef(false);
  // No dependency list: the handler's ref is set during render.
  useEffect(() => {
    const serverId = resumeFor.current;
    if (serverId === null || configLoading) return;
    if (showIdpList) {
      resumeFor.current = null;
      const server = jmapServers.find((s) => s.id === serverId);
      if (server) void handleIdpSelect(server, true);
      else clearProviderLeft();
    } else if (isAddAccountMode && oauthMetadata && handleOAuthLoginRef.current) {
      resumeFor.current = null;
      resumedAfterProviderSignOut.current = true;
      void handleOAuthLoginRef.current();
    }
  });
  return { lastIdp, idpPending, idpFailed, handleIdpSelect, resumedAfterProviderSignOut };
}

export type LoginIdpList = ReturnType<typeof useLoginIdpList>;
