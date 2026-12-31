import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { jobSchema, type JobData, type QueueName } from '@ims/contracts';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { jobOptions, priorityOf } from './queue-rules.js';

/** The only way a job enters a queue. */
@Injectable()
export class JobPublisher implements OnModuleDestroy {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(@Inject(Redis) private readonly redis: Redis) {}

  async publish(name: QueueName, job: JobData): Promise<void> {
    const data = jobSchema.parse(job);
    const options = { jobId: data.eventId, ...priorityOf(name, data.type) };
    await this.queue(name).add(data.type, data, options);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }

  private queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.redis, defaultJobOptions: jobOptions(name) });
      this.queues.set(name, queue);
    }
    return queue;
  }
}
