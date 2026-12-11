// One thread per story: the event's when the story is an event, its own otherwise.
import { asc, eq } from 'drizzle-orm';
import { columns, db } from '../../db/client.js';
import { media, storyComment } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { addComment, commentsOf } from '../events/index.js';
import { storyFiles, storyKey } from './stories.js';

export type StoryComment = {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  at: Date;
};

async function storyOf(mediaId: string): Promise<{ key: string; eventId: string | null } | null> {
  const files = await storyFiles(mediaId);
  if (files.length === 0) return null;
  const key = (
    await db
      .select({ key: storyKey('media') })
      .from(media)
      .where(eq(media.id, mediaId))
  )[0]?.key;
  return { key: String(key), eventId: files.find((f) => f.eventId)?.eventId ?? null };
}

/** Oldest first; `null` when there is no such file. */
export async function storyComments(mediaId: string): Promise<StoryComment[] | null> {
  const story = await storyOf(mediaId);
  if (!story) return null;
  const thread = story.eventId ? await commentsOf(story.eventId) : null;
  if (thread)
    return thread
      .filter((c) => c.kind === 'comment')
      .map(({ id, authorId, authorName, body, at }) => ({ id, authorId, authorName, body, at }));
  return (
    await db
      .select(columns(storyComment))
      .from(storyComment)
      .where(eq(storyComment.storyId, story.key))
      .orderBy(asc(storyComment.at), asc(storyComment.id))
  ).map(({ storyId: _, ...c }) => c);
}

/** `null` when there is no such file. The author is copied, so the thread outlives the account. */
export async function addStoryComment(
  mediaId: string,
  author: { id: string; name: string },
  body: string,
): Promise<StoryComment | null> {
  const story = await storyOf(mediaId);
  if (!story) return null;
  const onEvent = story.eventId ? await addComment(story.eventId, author, body) : null;
  if (onEvent) {
    const { id, authorId, authorName, at } = onEvent;
    return { id, authorId, authorName, body: onEvent.body, at };
  }
  const { storyId: _, ...made } = (
    await db
      .insert(storyComment)
      .values({
        id: newId(),
        storyId: story.key,
        authorId: author.id,
        authorName: author.name,
        body,
      })
      .returning(columns(storyComment))
  )[0]!;
  return made;
}
