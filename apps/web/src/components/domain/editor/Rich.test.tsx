import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Rich } from './Rich';

const html = (text: string) => renderToStaticMarkup(<Rich text={text} />);

describe('Rich', () => {
  it('draws the marks the box can write', () => {
    expect(html('**loud**')).toContain('<strong');
    expect(html('*quiet*')).toContain('<em');
    expect(html('_quiet_')).toContain('<em');
    expect(html('***both***')).toMatch(/<em[^>]*><strong/);
    expect(html('~~gone~~')).toContain('<s');
    expect(html('`code`')).toContain('<code');
    expect(html('> said')).toContain('<blockquote');
  });

  it('keeps a run of list lines in one list and a paragraph on its own line', () => {
    const list = html('- one\n- two');
    expect(list.match(/<li/g)).toHaveLength(2);
    expect(list.match(/<ul/g)).toHaveLength(1);
    expect(html('1. one\n2. two')).toContain('<ol');
    expect(html('one\ntwo').match(/<p/g)).toHaveLength(2);
  });

  it('follows only a link that says where it goes', () => {
    expect(html('[site](https://example.com)')).toContain('href="https://example.com"');
    const script = html('[tap](javascript:alert(1))');
    expect(script).not.toContain('href');
    expect(script).toContain('[tap]');
  });

  it('shows text that is not markdown as it was written', () => {
    const plain = html('two < three & four > one');
    expect(plain).toContain('two &lt; three &amp; four &gt; one');
    expect(html('<img src=x onerror=alert(1)>')).not.toContain('<img');
  });
});
