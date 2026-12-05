import { useRouter } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { goToSection, type SectionGroup } from "./sections";

/**
 * A link to one section of a sections page. Not the router's Link: that marks every link to the
 * page as the current page whatever the hash, while here only the section in view is current
 * (`aria-current="location"`, from the scrollspy).
 */
export function SectionLink(props: {
  readonly group: SectionGroup;
  readonly section: string;
  readonly current: boolean;
  readonly className?: string;
  readonly role?: "menuitem";
  readonly tabIndex?: -1;
  readonly onClick?: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const router = useRouter();
  const target = { to: props.group.to, hash: props.section } as const;
  const location = router.buildLocation(target);
  const follow = (event: MouseEvent<HTMLAnchorElement>): void => {
    // A new tab or window keeps the browser's own handling.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    props.onClick?.();
    void router.navigate(target);
    goToSection(props.section);
  };
  return (
    <a
      href={router.history.createHref(location.publicHref)}
      className={props.className}
      {...(props.role === undefined ? {} : { role: props.role })}
      {...(props.tabIndex === undefined ? {} : { tabIndex: props.tabIndex })}
      {...(props.current ? { "aria-current": "location" as const } : {})}
      onClick={follow}
    >
      {props.children}
    </a>
  );
}
