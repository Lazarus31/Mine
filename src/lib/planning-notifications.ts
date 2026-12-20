import { Capacitor, registerPlugin } from "@capacitor/core";
import { debtReminderDates, type Debt } from "../data/planning.ts";

type ScheduledNotice = { id: number; title: string; body: string; schedule: { at: Date; allowWhileIdle?: boolean } };
const LocalNotifications = registerPlugin<{
  enable: () => Promise<{ display: string }>;
  schedule: (options: { notifications: ScheduledNotice[] }) => Promise<void>;
  cancel: (options: { notifications: { id: number }[] }) => Promise<void>;
}>("PlanningNotifications");

export async function enablePlanningNotifications() {
  if (Capacitor.isNativePlatform()) {
    return (await LocalNotifications.enable()).display === "granted";
  }
  return "Notification" in window && (await Notification.requestPermission()) === "granted";
}

function notificationId(value: string) {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) % 1000000000 + 1000000000;
}

let scheduleQueue: Promise<void> = Promise.resolve();
export function syncDebtReminders(debts: Debt[], enabled: boolean, today: string, scope: string) {
  if (!Capacitor.isNativePlatform()) return Promise.resolve();
  scheduleQueue = scheduleQueue.catch(() => {}).then(async () => {
    const storageKey = "mine.scheduledDebtIds";
    const oldIds: number[] = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (oldIds.length) await LocalNotifications.cancel({ notifications: oldIds.map(id => ({ id })) });
    localStorage.removeItem(storageKey);
    if (!enabled) return;
    const notifications = debts.flatMap(debt => debtReminderDates(debt, today).map(reminder => ({
      id: notificationId(scope + ":" + debt.id + ":" + debt.dueDate + ":" + reminder.stage),
      title: "Mine repayment reminder",
      body: reminder.stage === "soon" ? "A repayment is due soon. Open Mine for details." : "A repayment is overdue. Open Mine for details.",
      schedule: { at: new Date(reminder.date + "T09:00:00+03:00"), allowWhileIdle: true },
    }))).filter(item => item.schedule.at.getTime() > Date.now());
    if (notifications.length) {
      await LocalNotifications.schedule({ notifications });
      localStorage.setItem(storageKey, JSON.stringify(notifications.map(item => item.id)));
    }
  });
  return scheduleQueue;
}

export async function deliverPlanningAlert(kind: "debt" | "budget", severity: string, key: string) {
  const title = kind === "debt" ? "Mine repayment reminder" : "Mine spending alert";
  const body = kind === "debt" ? "A repayment needs your attention. Open Mine for details."
    : severity === "exceeded" ? "A spending limit has been reached. Open Mine for details." : "You are approaching a spending limit. Open Mine for details.";
  if (Capacitor.isNativePlatform()) {
    await LocalNotifications.schedule({ notifications: [{ id: notificationId("alert:" + key), title, body,
      schedule: { at: new Date(Date.now() + 1500) } }] });
  } else if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body, tag: key });
  } else throw new Error("Notifications are unavailable.");
}
