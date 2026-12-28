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
 *  through the host's confirmation, a web address the host won't open as text with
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
  // `mailto:` and `tel:` too: without a target, the click replaces the whole wiki with the
  // browser's error page, because the host lets this frame go to no other address.
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={route.kind === 'external' ? openExternalOnClick(href, deps) : undefined}
      {...rest}
    >
      {children}
    </a>
  );
}
