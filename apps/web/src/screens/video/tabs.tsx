import { useLocation } from 'react-router-dom';
import { useGo } from '@/components/nav';
import { Segmented } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';

type VideoTab = 'library' | 'requests';

/** Video is one page in two parts; each part is its own address so a link lands on it. */
export function VideoTabs() {
  const { pathname } = useLocation();
  const go = useGo();
  const value: VideoTab = pathname.startsWith('/video/requests') ? 'requests' : 'library';
  return (
    <Segmented<VideoTab>
      value={value}
      onChange={(next) => go(`/video/${next}`)}
      options={[
        { value: 'library', label: m.common_term_library() },
        { value: 'requests', label: m.common_term_requests() },
      ]}
    />
  );
}
