import { Injectable } from '@nestjs/common';
import { GameId, Prisma } from '@prisma/client';

import { dedupLockKey } from '@/common/utils';
import { SUBMIT_RESULT_TX } from '@/common/constants';
import { PrismaService } from '@/infra/prisma/prisma.service';
import { PartitionService } from '@/infra/maintenance/partition.service';
import type { SubmitResultDto } from '@/features/results/dto/submit-result.dto';
import { LeaderboardScoreApplyService } from '@/features/leaderboard/leaderboard-score-apply.service';

export interface BatchSubmitResult {
  insertedCount: number;
  newBest: null | number;
  /** Submitting guest rank after this batch (computed inside the same TX). */
  currentRank: null | number;
  previousBest: null | number;
  /** Rank of the pre-update #100 guest after this batch (same TX), if tracked. */
  displacedGuestRank: null | number;
  guestAtRank100BeforeGuestId: null | string;
}

@Injectable()
export class ResultsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly partitionService: PartitionService,
    private readonly leaderboardScoreApply: LeaderboardScoreApplyService,
  ) {}

  async submitValidatedBatch(
    gameId: GameId,
    guestId: string,
    items: SubmitResultDto[],
  ): Promise<BatchSubmitResult> {
    await this.partitionService.ensurePartitionForInsertDate(new Date());

    return this.prisma.$transaction(
      async (tx) => {
        let insertedCount = 0;
        const insertedScores: number[] = [];

        for (const item of items) {
          const lockKey = dedupLockKey(gameId, guestId, item.clientResultId);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

          const existing = await tx.gameResult.findFirst({
            select: { id: true },
            orderBy: { createdAt: 'desc' },
            where: {
              gameId,
              guestId,
              clientResultId: item.clientResultId,
            },
          });

          if (existing) {
            continue;
          }

          await tx.gameResult.create({
            data: {
              gameId,
              guestId,
              score: item.score,
              clientResultId: item.clientResultId,
              metadata: item.metadata as undefined | Prisma.InputJsonValue,
              playedAt: item.playedAt ? new Date(item.playedAt) : undefined,
            },
          });

          insertedCount++;
          insertedScores.push(item.score);
        }

        if (insertedCount === 0) {
          return emptyBatchResult();
        }

        const maxScore = Math.max(...insertedScores);
        const delta = await this.leaderboardScoreApply.applyBestScoreAndCollectDelta(
          tx,
          gameId,
          guestId,
          maxScore,
        );

        return {
          insertedCount,
          ...delta,
        };
      },
      { maxWait: SUBMIT_RESULT_TX.maxWait, timeout: SUBMIT_RESULT_TX.timeout },
    );
  }
}

function emptyBatchResult(): BatchSubmitResult {
  return {
    newBest: null,
    insertedCount: 0,
    currentRank: null,
    previousBest: null,
    displacedGuestRank: null,
    guestAtRank100BeforeGuestId: null,
  };
}
