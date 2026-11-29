// app-kit membership/ (Spec 2, "membership/"): Spec 9's orgs, members,
// invitations, joinRequests, groups, moves and change-feed calls,
// moved out of the sign-in kit unchanged in behaviour.
//
// createMembership(kit) takes a MemberSpark sign-in kit and reads only
// its one internal seam, kit._centre: apiJson and apiFetch (the
// product's own client credential), the kit's config, and the
// group-check cache with dropChecks, which the kit's events road also
// drops. The centre enforces who may write (Spec 9 rule 1); these calls
// only carry the acting person's sign-in.

const MEMBER_TTL_MS = 5 * 60 * 1000; // membership answers, cached at most 5 minutes
const FEED_TTL_MS = 5 * 60 * 1000; // the change feed is re-read before a kept answer is used past this

export function createMembership(kit) {
  if (!kit || !kit._centre) throw new Error("createMembership needs a MemberSpark sign-in kit: kit._centre is missing");
  const { apiJson, apiFetch, config: cfg, checks: checkCache, dropChecks } = kit._centre;

  const memberCache = new Map();
  let feedCursor = null, feedAt = 0;
  async function refreshFeed() {
    try {
      const res = await apiFetch("/changes" + (feedCursor ? "?since=" + encodeURIComponent(feedCursor) : ""));
      if (res.ok) {
        const feed = await res.json();
        for (const change of feed.changes || []) {
          if (change.group_id) {
            dropChecks(change.group_id, change.kind === "group.standing_changed" ? change.sub : null);
            continue;
          }
          for (const key of [...memberCache.keys()]) {
            if (key.includes(change.sub || "") || key.includes(change.organization_id || "")) memberCache.delete(key);
          }
        }
        if (feed.cursor) feedCursor = feed.cursor;
      }
    } catch { /* the feed is a freshness aid; the 5-minute cache stands without it */ }
    feedAt = cfg.now();
  }
  async function cached(key, load) {
    const hit = memberCache.get(key);
    if (hit && cfg.now() - hit.at < MEMBER_TTL_MS) {
      if (cfg.now() - feedAt > FEED_TTL_MS) { await refreshFeed(); return cached(key, load); }
      return hit.value;
    }
    const value = await load();
    memberCache.set(key, { value, at: cfg.now() });
    return value;
  }

  const members = {
    account: (sub) => cached("account:" + sub, () => apiJson(`/accounts/${encodeURIComponent(sub)}`)),
    // #436: the pick, written from a product's account screen —
    // the person's own ID token rides as the acting proof (the
    // createOrganization shape). The answer carries the letters
    // and the new combo ({ sub, initials, initials_combo }), so
    // the product renders the person's mark at once; the cached
    // account read is dropped so the next read is fresh.
    setInitialsCombo: async (sub, combo, actingIdToken) => {
      const out = await apiJson(`/accounts/${encodeURIComponent(sub)}/initials`,
        { method: "POST", body: JSON.stringify({ combo, acting_id_token: actingIdToken }) });
      memberCache.delete("account:" + sub);
      return out;
    },
    organizations: (sub) => cached("orgs:" + sub, () => apiJson(`/accounts/${encodeURIComponent(sub)}/organizations`)),
    member: (org, sub) => cached(`member:${org}:${sub}`, async () => {
      const res = await apiFetch(`/organizations/${encodeURIComponent(org)}/members/${encodeURIComponent(sub)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("MemberSpark API " + res.status);
      return res.json();
    }),
    members: (org) => cached("members:" + org, () => apiJson(`/organizations/${encodeURIComponent(org)}/members`)),
    organization: (org) => cached("org:" + org, () => apiJson(`/organizations/${encodeURIComponent(org)}`)),
    setPaidUpUntil: (org, sub, date) => apiJson(
      `/organizations/${encodeURIComponent(org)}/members/${encodeURIComponent(sub)}/paid-up-until`,
      { method: "PUT", body: JSON.stringify({ paid_up_until: date }) }),
    createOrganization: (name, organizationTermsVersion, actingIdToken) => apiJson("/organizations",
      { method: "POST", body: JSON.stringify({ name, organization_terms_version: organizationTermsVersion, acting_id_token: actingIdToken }) }),
    invite: (org, emails, actingIdToken) => apiJson(
      `/organizations/${encodeURIComponent(org)}/invitations`,
      { method: "POST", body: JSON.stringify({ emails, acting_id_token: actingIdToken }) }),
    joinRequest: (org, actingIdToken) => apiJson(
      `/organizations/${encodeURIComponent(org)}/join-requests`,
      { method: "POST", body: JSON.stringify({ acting_id_token: actingIdToken }) }),
    deletedAccounts: (since) => apiJson("/deleted-accounts" + (since ? "?since=" + encodeURIComponent(since) : "")),
  };

  // ---- groups (Spec 9, #1760) ----
  // groups.check is held up to 5 minutes (record 0003) and dropped
  // the moment its notice arrives — pushed to events(), or read
  // from the change feed when a push was missed. While the centre
  // is unreachable a held answer serves out its own clock, never
  // past it: then the call fails with the code unavailable.
  const checkKey = (group, sub) => group + "\n" + sub;
  async function heldCheck(group, sub) {
    const key = checkKey(group, sub);
    let hit = checkCache.get(key);
    if (hit && cfg.now() - hit.at < MEMBER_TTL_MS && cfg.now() - feedAt > FEED_TTL_MS) {
      await refreshFeed();
      hit = checkCache.get(key);
    }
    if (hit && cfg.now() - hit.at < MEMBER_TTL_MS) return hit.answer;
    let out;
    try {
      out = await apiJson(`/groups/${encodeURIComponent(group)}/check/${encodeURIComponent(sub)}`);
    } catch (e) {
      if (e && e.code) throw e;
      const err = new Error("MemberSpark is unreachable and no held answer stands for this check");
      err.code = "unavailable";
      throw err;
    }
    checkCache.set(key, { answer: out.answer, at: cfg.now() });
    return out.answer;
  }
  const g = (group) => "/groups/" + encodeURIComponent(group);
  const post = (path, body, actingIdToken) => apiJson(path, {
    method: "POST",
    body: JSON.stringify({ ...(body || {}), ...(actingIdToken ? { acting_id_token: actingIdToken } : {}) }),
  });
  // A write that changes a group's people drops its held checks.
  const peopleWrite = async (group, path, body, actingIdToken) => {
    const out = await post(path, body, actingIdToken);
    dropChecks(group, null);
    return out;
  };
  const getActing = (path, actingIdToken) => apiJson(path, actingIdToken ? { headers: { "x-acting-id-token": actingIdToken } } : {});
  const groups = {
    // owner: an organization id, or null for a group the signed-in
    // person owns. options: { leaveSetting } for an organization's
    // group, { timeZone } for a person's.
    create: (owner, name, options = {}, actingIdToken) => post("/groups", {
      name,
      ...(owner ? { organization_id: owner, leave_setting: options.leaveSetting } : { time_zone: options.timeZone }),
    }, actingIdToken),
    get: (group) => apiJson(g(group)),
    rename: (group, name, actingIdToken) => post(g(group) + "/rename", { name }, actingIdToken),
    setLeaveSetting: (group, setting, actingIdToken) => post(g(group) + "/leave-setting", { leave_setting: setting }, actingIdToken),
    delete: async (group, actingIdToken) => { const out = await post(g(group) + "/delete", {}, actingIdToken); dropChecks(group, null); return out; },
    addPerson: (group, sub, actingIdToken, { endsOn } = {}) =>
      peopleWrite(group, g(group) + "/people", { sub, ...(endsOn ? { ends_on: endsOn } : {}) }, actingIdToken),
    removePerson: (group, sub, actingIdToken) => peopleWrite(group, g(group) + "/people/" + encodeURIComponent(sub) + "/remove", {}, actingIdToken),
    undoRemove: (group, sub, actingIdToken) => peopleWrite(group, g(group) + "/people/" + encodeURIComponent(sub) + "/undo-remove", {}, actingIdToken),
    setEndsOn: (group, sub, date, actingIdToken) => peopleWrite(group, g(group) + "/people/" + encodeURIComponent(sub) + "/ends-on", { ends_on: date }, actingIdToken),
    leave: (group, actingIdToken) => peopleWrite(group, g(group) + "/leave", {}, actingIdToken),
    addOwner: (group, sub, actingIdToken) => post(g(group) + "/owners", { sub }, actingIdToken),
    removeOwner: (group, sub, actingIdToken) => post(g(group) + "/owners/" + encodeURIComponent(sub) + "/remove", {}, actingIdToken),
    addManager: (group, sub, actingIdToken) => post(g(group) + "/managers", { sub }, actingIdToken),
    removeManager: (group, sub, actingIdToken) => post(g(group) + "/managers/" + encodeURIComponent(sub) + "/remove", {}, actingIdToken),
    memberOf: (sub) => apiJson(`/accounts/${encodeURIComponent(sub)}/groups`),
    manages: (sub) => apiJson(`/accounts/${encodeURIComponent(sub)}/groups/manages`),
    people: (group, actingIdToken) => getActing(g(group) + "/people", actingIdToken),
    personState: (group, sub) => apiJson(g(group) + "/people/" + encodeURIComponent(sub)),
    joinLink: (group, actingIdToken) => getActing(g(group) + "/join-link", actingIdToken),
    rotateJoinLink: (group, actingIdToken) => post(g(group) + "/join-link/rotate", {}, actingIdToken),
    setJoinApproval: (group, on, actingIdToken) => post(g(group) + "/join-approval", { on: !!on }, actingIdToken),
    join: (token, actingIdToken) => post("/groups/join", { token }, actingIdToken),
    invite: (group, emails, actingIdToken) => post(g(group) + "/invitations", { emails }, actingIdToken),
    askToJoin: (group, actingIdToken) => post(g(group) + "/join-requests", {}, actingIdToken),
    registerUse: (group, actingIdToken) => post(g(group) + "/uses", {}, actingIdToken),
    // A product ends its own use with no person; naming another
    // product needs its owner's or admin's fresh sign-in.
    endUse: async (group, product, actingIdToken) => {
      const out = await post(g(group) + "/uses/end", product ? { product } : {}, actingIdToken);
      if (!product) dropChecks(group, null);
      return out;
    },
    check: heldCheck,
  };

  // ---- organizations, members, invitations, join requests (Spec 9, #1761) ----
  // The rest of the centre's membership roads, one call each. A
  // write carries the acting person's fresh ID token; the centre's
  // failure word rides the thrown error as its code, unchanged.
  // A write drops the held reads it could change.
  const o = (org) => "/organizations/" + encodeURIComponent(org);
  const m = (org, sub) => o(org) + "/members/" + encodeURIComponent(sub);
  function dropMember(org, sub) {
    for (const key of [...memberCache.keys()]) {
      if ((org && key.includes(org)) || (sub && key.includes(sub))) memberCache.delete(key);
    }
  }
  const memberWrite = async (org, sub, run) => {
    const out = await run();
    dropMember(org, sub);
    checkCache.clear();
    return out;
  };
  const isGroup = (target) => String(target).startsWith("grp_");
  const listPath = (target, tail, { state, cursor } = {}) => {
    const q = new URLSearchParams();
    if (state) q.set("state", state);
    if (cursor) q.set("cursor", cursor);
    const qs = q.toString();
    return (isGroup(target) ? g(target) : o(target)) + tail + (qs ? "?" + qs : "");
  };
  const orgs = {
    // options: { termsVersion, grant, timeZone, handle, province }.
    create: (name, options = {}, actingIdToken) => post("/organizations", {
      name,
      organization_terms_version: options.termsVersion,
      ...(options.grant ? { grant: options.grant } : {}),
      ...(options.timeZone ? { time_zone: options.timeZone } : {}),
      ...(options.handle ? { handle: options.handle } : {}),
      ...(options.province ? { province: options.province } : {}),
    }, actingIdToken),
    get: (org) => apiJson(o(org)),
    // fields as the centre names them: name, handle, province,
    // time_zone, grace_days, trial_days.
    update: async (org, fields, actingIdToken) => {
      const out = await apiJson(o(org), { method: "PATCH", body: JSON.stringify({ ...(fields || {}), acting_id_token: actingIdToken }) });
      dropMember(org, null);
      return out;
    },
    connect: (org, grant, actingIdToken) => post(o(org) + "/connect", { grant }, actingIdToken),
    disconnect: async (org) => { const out = await post(o(org) + "/disconnect", {}); dropMember(org, null); return out; },
    mine: (sub) => apiJson(`/accounts/${encodeURIComponent(sub)}/organizations`),
  };
  Object.assign(members, {
    // options: { state, cursor } — the page's next_cursor reads on.
    list: (org, { state, cursor } = {}) => {
      const q = new URLSearchParams();
      if (state) q.set("state", state);
      if (cursor) q.set("cursor", cursor);
      return apiJson(o(org) + "/members" + (q.size ? "?" + q : ""));
    },
    get: async (org, sub) => {
      try { return await apiJson(m(org, sub)); } catch (e) { if (e && e.status === 404) return null; throw e; }
    },
    setStanding: (org, sub, standing, actingIdToken) => memberWrite(org, sub, () => post(m(org, sub) + "/standing", { standing }, actingIdToken)),
    remove: (org, sub, actingIdToken) => memberWrite(org, sub, () => post(m(org, sub) + "/remove", {}, actingIdToken)),
    leave: (org, actingIdToken) => memberWrite(org, null, () => post(o(org) + "/leave", {}, actingIdToken)),
    setPaidThrough: (org, sub, date, { graceUntil } = {}) => memberWrite(org, sub, () => apiJson(m(org, sub) + "/paid-through",
      { method: "PUT", body: JSON.stringify({ paid_through: date, ...(graceUntil ? { grace_until: graceUntil } : {}) }) })),
  });
  // target: an organization id, or a group id (grp_...).
  const invitations = {
    // { mail: false }: the centre records the invitations and sends no mail (#1780).
    send: (target, emails, actingIdToken, { mail } = {}) => post((isGroup(target) ? g(target) : o(target)) + "/invitations",
      mail === undefined ? { emails } : { emails, mail }, actingIdToken),
    // #1781: an organization's or a group's invitations, 200 a page.
    list: (target, opts, actingIdToken) => getActing(listPath(target, "/invitations", opts), actingIdToken),
    accept: (id, actingIdToken) => memberWrite(null, null, () => post("/invitations/" + encodeURIComponent(id) + "/accept", {}, actingIdToken)),
    decline: (id, actingIdToken) => post("/invitations/" + encodeURIComponent(id) + "/decline", {}, actingIdToken),
    withdraw: (id, actingIdToken) => post("/invitations/" + encodeURIComponent(id) + "/withdraw", {}, actingIdToken),
  };
  const joinRequests = {
    ask: (target, actingIdToken) => post((isGroup(target) ? g(target) : o(target)) + "/join-requests", {}, actingIdToken),
    list: (target, opts, actingIdToken) => getActing(listPath(target, "/join-requests", opts), actingIdToken),
    approve: (id, actingIdToken) => memberWrite(null, null, () => post("/join-requests/" + encodeURIComponent(id) + "/approve", {}, actingIdToken)),
    refuse: (id, actingIdToken) => post("/join-requests/" + encodeURIComponent(id) + "/refuse", {}, actingIdToken),
    withdraw: (id, actingIdToken) => post("/join-requests/" + encodeURIComponent(id) + "/withdraw", {}, actingIdToken),
  };
  // Rule 5's registry: the product's own role names, which no group
  // may take. register replaces the whole list.
  const roleNames = {
    register: (names) => apiJson("/role-names", { method: "PUT", body: JSON.stringify({ names }) }),
    list: () => apiJson("/role-names"),
  };
  // A product's move (Spec 9 step 8, #1779): its own records copied
  // into the centre, at most 100 a call, each record once by its
  // source id. close ends the move; status reads it either way.
  const movePath = "/moves/" + encodeURIComponent(cfg.clientId);
  const moves = {
    write: (records) => post(movePath + "/records", { records }),
    status: () => apiJson(movePath),
    close: () => post(movePath + "/close", {}),
    // #1782: the nightly comparison, { at, tables, differences }.
    reportComparison: (report) => post(movePath + "/comparison", report),
    // #1789: the steps the centre does not run, for Membership
    // health — step 1 { at, product_bookmark, centre_bookmark,
    // restore_proved }, step 2 { at, tables: [{ table, state,
    // source_count, centre_count }] }, step 5 { at }.
    reportRestorePoint: (report) => post(movePath + "/restore-point", report),
    reportDryRun: (report) => post(movePath + "/dry-run", report),
    reportDrop: (report) => post(movePath + "/drop", report),
  };
  // The change feed, read directly (the kit also reads it itself to
  // drop held answers).
  const changes = (since) => apiJson("/changes" + (since ? "?since=" + encodeURIComponent(since) : ""));

  return { members, groups, orgs, invitations, joinRequests, roleNames, moves, changes };
}
