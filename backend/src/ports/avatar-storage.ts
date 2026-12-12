export interface AvatarStorage {
  putObject(storagePath: string, data: Buffer, contentType: string): Promise<void>;
  getObject(storagePath: string): Promise<Buffer | null>;
  deleteObject(storagePath: string): Promise<void>;
}
