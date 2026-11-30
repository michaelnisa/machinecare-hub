import { NavLink as RouterNavLink, NavLinkProps, useLocation } from "react-router-dom";
import { forwardRef } from "react";
import { cn } from "@/lib/utils";

interface NavLinkCompatProps extends Omit<NavLinkProps, "className"> {
  className?: string;
  activeClassName?: string;
  pendingClassName?: string;
}

const NavLink = forwardRef<HTMLAnchorElement, NavLinkCompatProps>(
  ({ className, activeClassName, pendingClassName, to, ...props }, ref) => {
    const location = useLocation();

    return (
      <RouterNavLink
        ref={ref}
        to={to}
        className={({ isActive, isPending }) => {
          let actuallyActive = isActive;
          if (typeof to === "string") {
            const [toPath, toQuery] = to.split("?");
            if (toPath !== location.pathname) {
              actuallyActive = false;
            } else if (toQuery) {
              const toParams = new URLSearchParams(toQuery);
              const currentParams = new URLSearchParams(location.search);
              let matches = true;
              toParams.forEach((val, key) => {
                if (currentParams.get(key) !== val) {
                  matches = false;
                }
              });
              actuallyActive = matches;
            } else {
              const currentParams = new URLSearchParams(location.search);
              const currentTab = currentParams.get("tab");
              actuallyActive = !currentTab || currentTab === "employees";
            }
          }
          return cn(className, actuallyActive && activeClassName, isPending && pendingClassName);
        }}
        {...props}
      />
    );
  },
);

NavLink.displayName = "NavLink";

export { NavLink };
