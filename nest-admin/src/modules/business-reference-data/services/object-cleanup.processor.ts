import type { Job } from 'bull'
import { Process, Processor } from '@nestjs/bull'
import { MinioService } from '~/modules/netdisk/storage/minio.service'

export const DS_OBJECT_CLEANUP = 'ds-object-cleanup'

@Processor(DS_OBJECT_CLEANUP)
export class ReferenceObjectCleanupProcessor {
  constructor(private readonly minio: MinioService) {}

  @Process()
  async remove(job: Job<{ objectKey: string }>) {
    await this.minio.remove(job.data.objectKey)
  }
}
