"use client";

import { useCallback, useEffect, useState } from "react";
import { readLastIdp, rememberLastIdp } from "@/components/auth/idp-sign-in-list";
import { type PublicJmapServerEntry } from "@/lib/admin/jmap-servers";
import type { LoginServerState } from "./use-login-server-state";
import type { LoginServerSso } from "./use-login-server-sso";

/** The list of identity providers (OAUTH_ONLY with several servers): the one chosen last, the one starting, and the one that could not. */
export function useLoginIdpList(page: LoginServerState & LoginServerSso) {
  const { showIdpList, startServerSideSso } = page;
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

  const handleIdpSelect = useCallback(async (server: PublicJmapServerEntry) => {
    setIdpFailed(null);
    setIdpPending(server.id);
    rememberLastIdp(server.id);
    if (!(await startServerSideSso(server.id))) {
      setIdpPending(null);
      setIdpFailed(server.id);
    }
  }, [startServerSideSso]);
  return { lastIdp, idpPending, idpFailed, handleIdpSelect };
}

export type LoginIdpList = ReturnType<typeof useLoginIdpList>;
