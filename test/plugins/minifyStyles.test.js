import { expect, it } from 'vitest';
import { optimize } from '../../lib/svgo.js';

it('escapes style text instead of emitting a CDATA terminator', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>.a:hover{font-family:"]]&gt;&lt;script&gt;alert(1)&lt;/script&gt;"}</style><text class="a">x</text></svg>';

  const { data } = optimize(svg, { plugins: ['minifyStyles'] });

  expect(data).not.toContain('<![CDATA[');
  expect(data).not.toContain('<script>');
  expect(data).toContain(']]&gt;');
  expect(data).toContain('&lt;script&gt;');
});
