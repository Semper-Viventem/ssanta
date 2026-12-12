export interface AvatarImageProcessor {
  normalizeAvatar(input: Buffer): Promise<Buffer>;
}
