import { Router, Response } from 'express';
import { db } from '../config/db.js';
import { authenticateToken, AuthRequest } from '../middlewares/auth.middleware.js';

export const episodeRouter = Router();

// The local SQLite server cannot certify purchases in the production points ledger.
episodeRouter.get('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const episodeId = req.params.id;
    const userId = req.user!.userId;

    const episode = await db.episode.findUnique({
      where: { id: episodeId },
      include: {
        work: {
          include: { author: { select: { id: true, penName: true } } }
        }
      }
    });

    if (!episode || !episode.isPublished) {
      return res.status(404).json({ error: '회차를 찾을 수 없습니다.' });
    }

    if (episode.work.rating === 'AGE_18' && !req.user!.isAdultVerified) {
      return res.status(403).json({
        error: '성인 인증이 완료된 회원만 열람 가능합니다.',
        code: 'ADULT_VERIFICATION_REQUIRED'
      });
    }

    if (episode.episodeNumber < 1 || episode.episodeNumber > 2) {
      return res.status(402).json({
        code: 'POINTS_REQUIRED',
        error: '3화부터는 서비스의 포인트 열람권으로 읽을 수 있습니다.',
        episode: { id: episode.id, episodeNumber: episode.episodeNumber, title: episode.title }
      });
    }

    await db.userReadingHistory.create({
      data: {
        userId,
        workId: episode.workId,
        episodeId: episode.id,
        readTimeSeconds: 60
      }
    });

    await db.work.update({
      where: { id: episode.workId },
      data: { viewCount: { increment: 1 } }
    });

    await db.episodeStatistics.upsert({
      where: { episodeId },
      create: { episodeId, readCount: 1 },
      update: { readCount: { increment: 1 } }
    });

    return res.json({
      episode: {
        id: episode.id,
        workId: episode.workId,
        workTitle: episode.work.title,
        authorPenName: episode.work.author.penName,
        episodeNumber: episode.episodeNumber,
        title: episode.title,
        content: episode.content,
        authorComment: episode.authorComment,
        createdAt: episode.createdAt
      }
    });
  } catch (error: any) {
    return res.status(500).json({ error: error.message });
  }
});

