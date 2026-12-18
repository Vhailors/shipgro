import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
  Platform,
} from "react-native";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Secure from "expo-secure-store";
import * as Auth from "expo-auth-session";
import { z } from "zod";
import { PhoneItem, PhoneNotice, Id } from "@loop/contracts";
import {
  phone,
  worldOrder,
  type World,
} from "../../../../packages/design/src/tokens";
import { body, data, headline, look } from "../../worlds/look";
import { Block, Brand, Button, Strip, Tag } from "../../worlds/parts";
import { Evidence, Lane, MotionSettings, Note, Press, Rise, Settled, Uncover } from "../../worlds/motion";
import * as Notifications from "expo-notifications";

const origin = process.env.EXPO_PUBLIC_PROJECT_ORIGIN,
  issuer = process.env.EXPO_PUBLIC_OIDC_ISSUER;
const secure = { keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const Summary = PhoneItem.pick({ id: true, title: true, kind: true }).extend({
  tenant: Id,
  project: Id,
});
type Card = z.infer<typeof Summary> &
  Partial<Pick<PhoneItem, "evidence" | "actions" | "change">>;
const tokenKey = "phone.token",
  cacheKey = "phone.summaries";
class Access extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}
async function request(path: string, token: string, body?: object) {
  if (!origin?.startsWith("https://"))
    throw Error("Configure HTTPS project origin");
  const r = await fetch(new URL(path, origin).href, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
  });
  if (!r.ok) throw new Access(r.status);
  return r.json();
}
async function login() {
  if (!issuer?.startsWith("https://") || !origin?.startsWith("https://"))
    throw Error("Configure HTTPS sign-in");
  const config = {
      clientId: "loop-phone",
      redirectUri: origin + "/auth/callback",
      scopes: ["openid"],
      extraParams: { audience: "project-mobile" },
    },
    discovery = await Auth.fetchDiscoveryAsync(issuer);
  const flow = new Auth.AuthRequest({ ...config, usePKCE: true });
  const result = await flow.promptAsync(discovery, {
    preferUniversalLinks: true,
  });
  if (result.type !== "success" || !flow.codeVerifier)
    throw Error("Sign-in not completed");
  const session = await Auth.exchangeCodeAsync(
    {
      ...config,
      code: result.params.code,
      extraParams: { code_verifier: flow.codeVerifier },
    },
    discovery,
  );
  await Secure.setItemAsync(tokenKey, session.accessToken, secure);
  return session.accessToken;
}
const recorded = "Decision recorded.";
const nouns = { build: "runs", tend: "releases", grow: "posts" } as const;
const laneOf = (c: Card): World => phone.lanes[c.kind];
export default function Project() {
  const p = useLocalSearchParams<{
    id?: string;
    tenant?: string;
    item?: string;
  }>();
  return (
    <MotionSettings>
      <Inbox
        key={[p.id, p.tenant, p.item].join("/")}
        project={p.id}
        tenant={p.tenant}
        item={p.item}
      />
    </MotionSettings>
  );
}
function Inbox({
  project,
  tenant,
  item,
}: {
  project?: string;
  tenant?: string;
  item?: string;
}) {
  const [cards, setCards] = useState<Card[]>([]),
    [selected, select] = useState(item),
    [message, status] = useState("Loading inbox…"),
    [reply, setReply] = useState(""),
    [tail, setTail] = useState(""),
    [draft, setDraft] = useState<{
      id: string;
      op: NonNullable<Card["actions"]>[number];
      text?: string;
    }>(),
    // The item whose decision was refused because the app was disconnected, until it connects again.
    [refused, refuse] = useState<string>(),
    // Counts the drafts made, so each one brings the evidence under review forward once more.
    [review, bring] = useState(0),
    // Whether the app read the evidence again by itself, at start or on return. Only what the reader asked
    // for moves.
    [restored, restore] = useState(false),
    // Whether the last recorded decision is behind the reader: they have since chosen an item, opened a
    // lane or drafted.
    [past, pass] = useState(false),
    [online, connect] = useState(false);
  const focused = useIsFocused();
  const signing = useRef(false),
    running = useRef(false),
    epoch = useRef(0);
  const current = cards.find((c) => c.id === selected);
  const scoped = (c: Card) =>
    !project || (c.project === project && c.tenant === tenant);
  const insets = useSafeAreaInsets();
  // Until a lane is chosen, the inbox opens where the opened item or the first waiting
  // item is, so nothing that needs a decision starts hidden behind a strip.
  const [picked, pick] = useState<World>(),
    [left, leave] = useState<World>();
  const open =
    picked ??
    (current
      ? laneOf(current)
      : worldOrder.find((w) => cards.some((c) => laneOf(c) === w))) ??
    "build";
  // The pressed strip is gone once its lane is open, so a screen reader continues at the lane's name.
  // Sent from the name's layout, not from an effect: the native view does not exist until then, and the
  // event would be dropped.
  const name = useRef<React.ComponentRef<typeof Text>>(null),
    landing = useRef(false);
  function land() {
    if (!landing.current || !name.current) return;
    landing.current = false;
    AccessibilityInfo.sendAccessibilityEvent(name.current, "focus");
  }
  function openLane(w: World) {
    landing.current = true;
    leave(open);
    pick(w);
    pass(true);
    if (current && laneOf(current) !== w) {
      select(undefined);
      setTail("");
      setDraft(undefined);
      setReply("");
    }
  }
  async function lock() {
    epoch.current++;
    setCards([]);
    setTail("");
    setDraft(undefined);
    setReply("");
    connect(false);
    await Promise.all([
      Secure.deleteItemAsync(tokenKey),
      Secure.deleteItemAsync(cacheKey),
    ]);
    status("Sign in to see decisions.");
  }
  async function refresh(signIn = false, automatic = false) {
    if (running.current) return;
    running.current = true;
    const e = ++epoch.current;
    connect(false);
    setTail("");
    try {
      if (
        project &&
        (!Id.safeParse(project).success ||
          !Id.safeParse(tenant).success ||
          (item && !PhoneNotice.shape.item.safeParse(item).success))
      )
        throw new Access(404);
      if (signIn) {
        signing.current = true;
        await Secure.deleteItemAsync(cacheKey);
        setCards([]);
        setDraft(undefined);
      }
      const token = signIn
        ? await login()
        : await Secure.getItemAsync(tokenKey);
      if (!token) throw new Access(401);
      const scopes = z
        .array(z.object({ tenant: Id, project: Id }))
        .parse(await request("/phone", token));
      const list: Card[] = [];
      for (const scope of scopes.filter(
        (s) => !project || (s.project === project && s.tenant === tenant),
      )) {
        const items = PhoneItem.array().parse(
          await request(
            `/projects/${scope.tenant}/${scope.project}/phone`,
            token,
          ),
        );
        list.push(...items.map((i) => ({ ...i, ...scope })));
      }
      if (e !== epoch.current) return;
      setCards(list);
      connect(true);
      refuse(undefined);
      restore(automatic);
      status(
        item && !list.some((c) => c.id === item)
          ? "This notification no longer needs a decision."
          : list.length
            ? "Select an item to inspect its evidence."
            : "Nothing needs you right now.",
      );
      await Secure.setItemAsync(
        cacheKey,
        JSON.stringify(list.slice(0, 8).map((c) => Summary.strip().parse(c))),
        secure,
      );
    } catch (err) {
      if (e !== epoch.current) return;
      if (err instanceof Access) {
        await lock();
        return;
      }
      const cached = await Secure.getItemAsync(cacheKey);
      const parsed = Summary.array().safeParse(
        cached ? JSON.parse(cached) : [],
      );
      if (e !== epoch.current) return;
      setCards(parsed.success ? parsed.data.filter(scoped) : []);
      status("Offline · summaries only. No decisions will be sent.");
    } finally {
      signing.current = false;
      running.current = false;
    }
  }
  useEffect(() => {
    void refresh(false, true);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh(false, true);
      else {
        if (!signing.current) epoch.current++;
        setTail("");
        setCards((old) => old.map((c) => Summary.strip().parse(c)));
        connect(false);
      }
    });
    return () => {
      sub.remove();
      epoch.current++;
    };
  }, []);
  async function enableAlerts() {
    try {
      const token = await Secure.getItemAsync(tokenKey);
      if (!online || !token) throw Error();
      if (Platform.OS === "android")
        await Notifications.setNotificationChannelAsync("decisions", {
          name: "Decisions",
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      if (!(await Notifications.requestPermissionsAsync()).granted) {
        status("Notification permission is off.");
        return;
      }
      const projectId = Id.parse(process.env.EXPO_PUBLIC_EAS_PROJECT_ID);
      const address = await Notifications.getExpoPushTokenAsync({ projectId });
      await request("/phone", token, {
        platform: Platform.OS,
        address: address.data,
      });
      status("Device registered for decision notifications.");
    } catch (e) {
      if (e instanceof Access && e.status === 401) await lock();
      else status("Could not register this device for notifications.");
    }
  }
  async function submit(op: NonNullable<Card["actions"]>[number]) {
    if (!current || running.current) return;
    const id = current.id;
    if (op !== "tail" && (!draft || draft.op !== op || draft.id !== id)) {
      setDraft({ id, op, text: op === "reply" ? reply : undefined });
      refuse(undefined);
      restore(false);
      pass(true);
      bring((n) => n + 1);
      return;
    }
    if (!online) {
      refuse(id);
      restore(false);
      return;
    }
    running.current = true;
    const e = epoch.current;
    try {
      const token = await Secure.getItemAsync(tokenKey);
      if (!token) throw new Access(401);
      const path = `/projects/${current.tenant}/${current.project}/phone`;
      const fresh = PhoneItem.array().parse(await request(path, token));
      if (!fresh.some((i) => i.id === id && i.actions.includes(op)))
        throw new Access(409);
      if (e !== epoch.current) return;
      const result = await request(path, token, {
        item: id,
        op,
        text: op === "reply" ? draft?.text : undefined,
      });
      if (e !== epoch.current) return;
      if (op === "tail") {
        setTail(z.string().max(4096).parse(result.tail));
        return;
      }
      setDraft(undefined);
      setReply("");
      running.current = false;
      await refresh();
      status(recorded);
      pass(false);
    } catch (err) {
      if (err instanceof Access && [401, 403, 404].includes(err.status)) {
        await lock();
        return;
      }
      setTail("");
      setDraft(undefined);
      connect(false);
      status("Not confirmed. Refresh and check the timeline before retrying.");
    } finally {
      running.current = false;
    }
  }
  const l = look(open);
  // Said under the buttons, not in the message above them: a longer line there would move Confirm
  // away from where Draft was pressed.
  const note =
    current && refused === current.id && !online
      ? "Reconnect and review before confirming."
      : draft && draft.id === current?.id
        ? "Draft only. Confirm after reviewing the current evidence."
        : "";
  // Announced rather than left to a live region, which is silent while the note is below the fold. The
  // reader is still on the pressed button, so a draft ends with what that button does now.
  useEffect(() => {
    if (note && focused)
      AccessibilityInfo.announceForAccessibility(
        draft && !refused ? `${note} Confirm ${draft.op}.` : note,
      );
  }, [note, review]);
  // An earlier decision's success must not stand above a new draft. It keeps its room, or Confirm would move.
  const unseen = past && message === recorded;
  const chosenHere = !!current && laneOf(current) === open;
  const waiting = (w: World) => cards.filter((c) => laneOf(c) === w).length;
  const field = {
    minHeight: 48,
    paddingHorizontal: 12,
    color: l.ink,
    backgroundColor: l.field,
    borderWidth: l.border,
    borderColor: l.line,
    borderRadius: l.radius / 2,
    fontFamily: l.data === "VT323" ? l.data : l.text,
    fontSize: l.data === "VT323" ? 18 : 15,
  };
  return (
    // The status bar's icons take one colour, so the open world's ground runs under them
    // across the whole width and the strips begin below it.
    <View
      style={{ flex: 1, flexDirection: "row", paddingTop: insets.top, backgroundColor: l.ground }}
    >
      <StatusBar barStyle={open === "build" ? "light-content" : "dark-content"} />
      {worldOrder.map((w) =>
        w !== open ? (
          <Strip
            key={w}
            w={w}
            waiting={waiting(w)}
            top={76}
            open={() => openLane(w)}
          />
        ) : (
          <Lane
            key={w}
            w={w}
            left={left}
            hold={chosenHere}
          >
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                paddingTop: 8,
                // Room under a chosen item for its draft note, which would otherwise appear below
                // the last button of a lane already scrolled to its end.
                paddingBottom: insets.bottom + phone.pad + (chosenHere ? phone.target * 2 : 0),
                paddingHorizontal: 16,
                gap: phone.gap,
              }}
              keyboardShouldPersistTaps="handled"
            >
              <Rise style={{ gap: phone.gap }}>
                <Brand w={w} />
                <View>
                  <Text style={data(l)}>Needs me · {nouns[w]}</Text>
                  <Text
                    ref={name}
                    onLayout={land}
                    accessibilityRole="header"
                    style={headline(l, 52)}
                  >
                    {l.name}
                  </Text>
                </View>
                <Text
                  accessibilityLiveRegion="polite"
                  accessible={unseen ? false : undefined}
                  importantForAccessibility={unseen ? "no" : "auto"}
                  style={[body(l), { color: l.muted, opacity: unseen ? 0 : 1 }]}
                >
                  {message}
                </Text>
              </Rise>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                {online && (
                  <Button
                    w={w}
                    tone="quiet"
                    label="Enable notifications"
                    act={() => void enableAlerts()}
                  />
                )}
                <Button
                  w={w}
                  tone="quiet"
                  label="Refresh"
                  act={() => void refresh()}
                />
                <Button
                  w={w}
                  tone={online ? "quiet" : "accent"}
                  label={online ? "Sign out" : "Sign in"}
                  act={() => (online ? void lock() : void refresh(true))}
                />
              </View>
              {cards.length > 0 && !waiting(w) && (
                <Rise step={1}>
                  <Text style={body(l)}>Nothing in {l.name} needs you.</Text>
                </Rise>
              )}
              {cards
                .filter((c) => laneOf(c) === w)
                .map((c, i) => {
                  const chosen = c.id === current?.id;
                  return (
                    <Rise key={c.id} step={i + 1}>
                      <Block
                        l={l}
                        radius={l.radius}
                        fill={chosen && l.chosen === "fill" ? l.accent : l.card}
                        edge={chosen && l.chosen === "edge" ? l.accent : l.line}
                      >
                        <Press
                          accessibilityRole="button"
                          accessibilityState={{ selected: chosen }}
                          onPress={() => {
                            select(c.id);
                            setTail("");
                            setDraft(undefined);
                            setReply("");
                            refuse(undefined);
                            restore(false);
                            pass(true);
                          }}
                          style={{ padding: 16, gap: 8 }}
                        >
                          <Tag w={w} label={c.kind} />
                          <Text style={headline(l, 22)}>{c.title}</Text>
                        </Press>
                        {chosen && current && (
                          <Settled style={{ gap: 12, padding: 16, paddingTop: 0 }}>
                            <Evidence
                              key={`${current.evidence !== undefined}${review}`}
                              plays={online && !restored}
                            >
                              {!!current.change && (
                                <Text selectable style={data(l)}>
                                  {current.change}
                                </Text>
                              )}
                              <Text selectable style={body(l)}>
                                {current.evidence ??
                                  "Evidence requires a connection."}
                              </Text>
                            </Evidence>
                            {current.actions?.includes("reply") && (
                              <TextInput
                                accessibilityLabel="Thread reply"
                                placeholder="Thread reply"
                                placeholderTextColor={l.muted}
                                maxLength={1000}
                                value={reply}
                                onChangeText={(v) => {
                                  setDraft(undefined);
                                  setReply(v);
                                }}
                                style={field}
                              />
                            )}
                            <View
                              style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}
                            >
                              {(
                                current.actions ??
                                (current.kind === "release"
                                  ? (["approve", "reject"] as const)
                                  : [])
                              ).map((op) => {
                                const drafted =
                                  draft?.op === op && draft.id === current.id;
                                return (
                                  <Button
                                    key={op}
                                    w={w}
                                    tone={
                                      drafted
                                        ? "alt"
                                        : op === "approve" || op === "reply"
                                          ? "accent"
                                          : "quiet"
                                    }
                                    label={
                                      op === "tail"
                                        ? "Read terminal tail"
                                        : (drafted ? "Confirm " : "Draft ") + op
                                    }
                                    room={op === "tail" ? undefined : "Confirm " + op}
                                    act={() => void submit(op)}
                                  />
                                );
                              })}
                            </View>
                            {note && (
                              <Note key={note} plays={!restored}>
                                <Text style={body(l)}>{note}</Text>
                              </Note>
                            )}
                            {tail && (
                              <Uncover key={tail} cover={l.field} inset={l.border}>
                                <Text
                                  selectable
                                  style={[
                                    field,
                                    {
                                      fontFamily: "Geist Mono",
                                      fontSize: 13,
                                      paddingVertical: 10,
                                    },
                                  ]}
                                >
                                  {tail}
                                </Text>
                              </Uncover>
                            )}
                          </Settled>
                        )}
                      </Block>
                    </Rise>
                  );
                })}
            </ScrollView>
          </Lane>
        ),
      )}
    </View>
  );
}
