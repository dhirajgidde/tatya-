import type { Channel, ChannelId } from "@tatya/core";

const channels = new Map<ChannelId, Channel>();

export function registerChannel(channel: Channel): void {
  channels.set(channel.id, channel);
}

export function getChannel(id: ChannelId): Channel | undefined {
  return channels.get(id);
}

export function listChannels(): Channel[] {
  return [...channels.values()];
}

export function removeChannel(id: ChannelId): void {
  channels.delete(id);
}
