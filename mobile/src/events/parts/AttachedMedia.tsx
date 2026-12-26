import { useState } from 'react';
import type { MediaRow } from '@/api/schema';
import { MEDIA_FILE_STATUS } from '@/domain/meta';
import { Clip } from '@/media';
import { FileDownload } from '@/media/files';
import { fileLabel } from '@/media/retention';
import { GUTTER, SPACE } from '@/theme';
import { Empty, Group, Inset, ListRow, Txt } from '@/ui';

/** One attached file is previewed and handed off at a time; pending files remain selectable. */
export function AttachedMedia({ files, canDownload }: { files: MediaRow[]; canDownload: boolean }) {
  const [shown, setShown] = useState(files[0]?.id ?? '');
  const file = files.find((row) => row.id === shown) ?? files[0];
  if (!file) {
    return (
      <Inset>
        <Empty icon="paperclip">No media arrived with this card.</Empty>
      </Inset>
    );
  }
  return (
    <>
      <Group title="Attached media">
        {files.map((row) => {
          const status = MEDIA_FILE_STATUS[row.status];
          return (
            <ListRow
              key={row.id}
              title={row.fileName}
              subtitle={`${fileLabel(row)} · ${status.label}`}
              icon={status.icon}
              iconTone={status.tone}
              selected={row.id === file.id}
              chevron={false}
              onPress={() => setShown(row.id)}
            />
          );
        })}
      </Group>
      <Inset>
        <Clip
          key={file.id}
          mediaId={file.id}
          kind={file.kind}
          contentType={file.contentType}
          status={file.status}
          label={fileLabel(file)}
        />
      </Inset>
      {file.status === 'ready' ? (
        <Group>
          {canDownload ? (
            <FileDownload key={file.id} file={file} />
          ) : (
            <Txt
              face="footnote"
              tone="muted"
              style={{ paddingHorizontal: GUTTER, padding: SPACE.sm }}
            >
              Downloading requires media.download.
            </Txt>
          )}
        </Group>
      ) : null}
    </>
  );
}
