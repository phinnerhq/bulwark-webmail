"use client";

import { useState, useEffect, useRef } from "react";
import { offersOwnOAuth } from "@/lib/admin/jmap-servers";
import { IS_LITE } from "@/lib/lite";
import { readProviderLeft } from "@/lib/auth/parked-sign-in";
import { type ServerFieldError } from "@/components/auth/login-server-field";
import { emailDomain, unsupportedProvider } from "@/lib/auth/mail-server-address";
import type { LoginTarget } from "./use-login-target";
import type { LoginHandoff } from "./use-login-handoff";
import type { LoginConfig } from "./use-login-config";

/** The typed address and the server a sign-in goes to: the configured list, a kept account's server, or one looked up from the address. */
export function useLoginServerState(page: LoginTarget & LoginHandoff & LoginConfig) {
  const { allowCustomJmapEndpoint, configuredServerUrl, globalOauthClientId, globalOauthIssuerUrl, isAddAccountMode, isMobileHandoff, jmapServers, loginHint, oauthEnabled, oauthOnly, reauthenticateAccount, reauthenticateId, searchParams } = page;
  const [formData, setFormData] = useState({
    // An account restored from the list backup opens this form with its address.
    username: reauthenticateAccount?.username || (isAddAccountMode ? searchParams.get("username") : null) || loginHint,
    password: "",
  });
  // The account registry can hydrate after the first render of a direct link.
  const reauthenticateUsername = reauthenticateAccount?.username;
  useEffect(() => {
    if (reauthenticateUsername) setFormData({ username: reauthenticateUsername, password: "" });
  }, [reauthenticateId, reauthenticateUsername]);
  const [jmapEndpoint, setJmapEndpoint] = useState("");
  // Back from ending the provider's session: the sign-in it was for carries on.
  const [resumeServerId] = useState(() => (typeof window === "undefined" ? null : readProviderLeft()));
  // A link can name the server to sign in to, as `?server=<id>`: an app that
  // already signed its people in at that server's provider sends them here.
  const [linkedServerId] = useState(() => searchParams.get("server") || null);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(isAddAccountMode ? resumeServerId : linkedServerId);
  const [domainAutoLocked, setDomainAutoLocked] = useState(false);

  const hasServerList = jmapServers.length > 0;
  const selectedServer = hasServerList
    ? (reauthenticateAccount ? jmapServers.find((s) => s.url === reauthenticateAccount.serverUrl) : jmapServers.find((s) => s.id === selectedServerId) ?? jmapServers[0])
    : undefined;

  // Effective values: per-server overrides win, then global config.
  const serverUrl = reauthenticateAccount?.serverUrl || selectedServer?.url || configuredServerUrl;
  const effectiveOauthClientId = selectedServer?.oauth?.clientId || globalOauthClientId;
  // A selected server discovers against itself unless it has its own issuer;
  // the global issuer only applies without a server list (#952).
  const effectiveOauthIssuerUrl = selectedServer
    ? selectedServer.oauth?.issuerUrl || selectedServer.url
    : globalOauthIssuerUrl;
  // A server entry that names its own OAuth client and button label signs in
  // with OAuth even while OAuth is off globally: a Gmail bridge next to a
  // password server.
  const serverOauthEnabled = oauthEnabled || offersOwnOAuth(selectedServer);
  // A server of one's own (custom endpoint, the desktop app's standalone mode): the
  // email address comes first and the server is looked up from its domain (JMAP
  // well-known, SRV, then the admin's default). The field for it only opens when
  // nothing was found or the user wants another one. Lite has no server to ask
  // and keeps the field open.
  const customServerMode = !reauthenticateAccount && !hasServerList && allowCustomJmapEndpoint;
  const canLookUpServer = customServerMode && !IS_LITE;
  const [serverEditing, setServerEditing] = useState(false);
  // Change on a found server: another one is wanted, nothing failed.
  const [serverChanging, setServerChanging] = useState(false);
  // Asks for focus in the server field once it is on screen (the field mounts in the next render).
  const [serverFocusRequest, setServerFocusRequest] = useState(0);
  const [serverLookup, setServerLookup] = useState<{ domain: string; status: "looking" | "found" | "failed"; url: string | null } | null>(null);
  const [serverError, setServerError] = useState<ServerFieldError>(null);
  const [emailNeeded, setEmailNeeded] = useState(false);
  const serverInputRef = useRef<HTMLInputElement>(null);
  const serverLookups = useRef(new Map<string, Promise<string | null>>());
  const typedDomain = canLookUpServer ? emailDomain(formData.username) : "";
  const unsupportedMailProvider = typedDomain ? unsupportedProvider(typedDomain) : null;
  const lookupForAddress = serverLookup && serverLookup.domain === typedDomain ? serverLookup : null;
  // What the lookup found, else the admin's default once it found nothing (or for
  // a user name with no domain to look up).
  const autoServer = lookupForAddress?.status === "found"
    ? lookupForAddress.url
    : configuredServerUrl && (lookupForAddress?.status === "failed" || (!typedDomain && formData.username.trim() !== ""))
      ? configuredServerUrl
      : null;
  // OAuth-only with several servers: a button per identity provider in place
  // of the server menu and the single SSO button. Adding an account, the
  // mobile hand-off and Lite (no server-side SSO) keep the menu.
  const showIdpList = oauthOnly && jmapServers.length > 1 && !isAddAccountMode && !isMobileHandoff && !IS_LITE;
  return { formData, setFormData, reauthenticateUsername, jmapEndpoint, setJmapEndpoint, resumeServerId, linkedServerId, selectedServerId, setSelectedServerId, domainAutoLocked, setDomainAutoLocked, hasServerList, selectedServer, serverUrl, effectiveOauthClientId, effectiveOauthIssuerUrl, serverOauthEnabled, customServerMode, canLookUpServer, serverEditing, setServerEditing, serverChanging, setServerChanging, serverFocusRequest, setServerFocusRequest, serverLookup, setServerLookup, serverError, setServerError, emailNeeded, setEmailNeeded, serverInputRef, serverLookups, typedDomain, unsupportedMailProvider, lookupForAddress, autoServer, showIdpList };
}

export type LoginServerState = ReturnType<typeof useLoginServerState>;
