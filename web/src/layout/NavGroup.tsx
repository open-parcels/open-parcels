import { Link, useMatchRoute } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { t } from "../i18n";
import { Menu, MenuItem } from "./menu/Menu";
import { SectionLink } from "./SectionLink";
import { useCurrentSection, type SectionGroup } from "./sections";

/**
 * A split control in the header: the label leads to the group's page, the chevron opens a menu of
 * its sections. The menu lines up with the whole control.
 */
export function NavGroup({ group }: { readonly group: SectionGroup }): ReactNode {
  const anchor = useRef<HTMLLIElement>(null);
  const onPage = useMatchRoute()({ to: group.to }) !== false;
  const current = useCurrentSection();
  return (
    <li ref={anchor} className="nav-menu">
      <Link
        className="nav-item"
        to={group.to}
        title={group.label}
        activeProps={{ "aria-current": "page", className: "active" }}
      >
        <group.icon size={15} aria-hidden="true" />
        <span>{group.label}</span>
      </Link>
      <Menu
        label={group.label}
        anchor={anchor}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="nav-item nav-menu-toggle"
            aria-label={t.shell.sectionsOf({ page: group.label })}
            title={t.shell.sectionsOf({ page: group.label })}
          >
            <ChevronDown className="menu-chevron" size={14} aria-hidden="true" />
          </button>
        )}
      >
        {group.sections.map((section) => (
          <MenuItem
            key={section.id}
            icon={<section.icon size={16} aria-hidden="true" />}
            current={onPage && current === section.id}
            link={(props) => (
              <SectionLink
                {...props}
                group={group}
                section={section.id}
                current={onPage && current === section.id}
              />
            )}
          >
            {section.label}
          </MenuItem>
        ))}
        {group.links?.map((link) => (
          <MenuItem
            key={link.href}
            icon={<link.icon size={16} aria-hidden="true" />}
            link={(props) => <a {...props} href={link.href} target="_blank" rel="noopener" />}
          >
            {link.label}
          </MenuItem>
        ))}
      </Menu>
    </li>
  );
}
