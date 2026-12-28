import { use } from 'react';
import type { ReactNode } from 'react';
import { PlatformLink, openExternal } from '@immediately-run/sdk';
import { TinkerableContext } from '@immediately-run/sdk/TinkerableContext';
import { openExternalOnClick, outwardRoute } from '../lib/outwardLink';

interface Props {
  href: string;
  children?: ReactNode;
  className?: string;
}

const deps = {
  openExternal,
  openInBrowser: (url: string) => {
    window.open(url, '_blank', 'noreferrer');
  },
};

/** An absolute link out of the entry: a platform route through the host, an `https:` link
 *  opened by the host, a web address the host won't open as text with
 *  its address, anything else is the browser's. See `lib/outwardLink.ts`. */
export default function OutwardLink({ href, children, className = 'mdlink', ...rest }: Props) {
  const { outerHref } = use(TinkerableContext);
  const route = outwardRoute(href, outerHref);
  if (route.kind === 'platform') {
    return (
      <PlatformLink path={route.path} className={className} {...rest}>
        {children}
      </PlatformLink>
    );
  }
  if (route.kind === 'text') {
    return (
      <span className={className} {...rest}>
        {children === href ? href : <>{children} ({href})</>}
      </span>
    );
  }
  // Only a `#section` may navigate this frame. A `mailto:` or `tel:` that does replaces the
  // whole wiki with the browser's error page.
  return (
    <a
      className={className}
      href={href}
      {...(href.startsWith('#') ? {} : { target: '_blank', rel: 'noreferrer' })}
      onClick={route.kind === 'external' ? openExternalOnClick(href, deps) : undefined}
      {...rest}
    >
      {children}
    </a>
  );
}
