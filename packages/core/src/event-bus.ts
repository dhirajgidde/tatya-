import type { EventMap, EventBus as IEventBus } from "./types.js";

type EventHandler<T = unknown> = (data: T) => void;

export class EventBus implements IEventBus {
  private handlers = new Map<string, Set<EventHandler>>();

  emit<K extends keyof EventMap>(event: K, data: EventMap[K]): void {
    const set = this.handlers.get(event as string);
    if (!set) return;
    for (const handler of set) {
      try {
        handler(data);
      } catch {
        // Listeners should not break the emitter
      }
    }
  }

  on<K extends keyof EventMap>(event: K, handler: (data: EventMap[K]) => void): void {
    let set = this.handlers.get(event as string);
    if (!set) {
      set = new Set();
      this.handlers.set(event as string, set);
    }
    set.add(handler as EventHandler);
  }

  off<K extends keyof EventMap>(event: K, handler: (data: EventMap[K]) => void): void {
    const set = this.handlers.get(event as string);
    if (!set) return;
    set.delete(handler as EventHandler);
    if (set.size === 0) this.handlers.delete(event as string);
  }

  removeAllListeners(): void {
    this.handlers.clear();
  }
}
