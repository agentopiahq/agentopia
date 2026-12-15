'use client';

import { Dialog, DialogPanel } from '@headlessui/react';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/16/solid';
import { Bars3Icon, XMarkIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useState } from 'react';

import { Logo } from '@/components/Logo';
import { DOCS_PATH, GITHUB_URL, TITLE } from '@/constants';

/** `app`: a page of this app, which `next/link` can reach without a full load (the docs are another app). */
const navigation = [
  { name: 'About', href: '/about', external: false, app: true },
  { name: 'Docs', href: DOCS_PATH, external: false, app: false },
  { name: 'GitHub', href: GITHUB_URL, external: true, app: false },
];

/** Off-site links open in a new tab and say so with an icon. */
const linkProps = (external: boolean) =>
  external ? { target: '_blank', rel: 'noopener noreferrer' } : {};

function ExternalIcon() {
  return <ArrowTopRightOnSquareIcon aria-hidden="true" className="h-4 w-4 opacity-70" />;
}

export default function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="bg-transparent">
      <nav
        aria-label="Global"
        className="mx-auto flex max-w-7xl items-center justify-between gap-x-6 p-6 lg:px-8"
      >
        <div className="flex lg:flex-1">
          <Link href="/" className="-m-1.5 p-1.5">
            <span className="sr-only">{TITLE}</span>
            <Logo />
          </Link>
        </div>
        <div className="hidden text-gray-600 hover:text-gray-900 lg:flex lg:gap-x-12">
          {navigation.map(({ app, ...item }) => {
            const Anchor = app ? Link : 'a';
            return (
              <Anchor
                key={item.name}
                href={item.href}
                {...linkProps(item.external)}
                className="inline-flex items-center gap-x-1.5 font-semibold leading-6 text-slate-700"
              >
                {item.name}
                {item.external && <ExternalIcon />}
              </Anchor>
            );
          })}
        </div>
        <div className="flex lg:hidden">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="-m-2.5 inline-flex items-center justify-center rounded-md p-2.5 text-gray-700"
          >
            <span className="sr-only">Open main menu</span>
            <Bars3Icon aria-hidden="true" className="h-6 w-6" />
          </button>
        </div>
      </nav>

      <Dialog open={mobileMenuOpen} onClose={setMobileMenuOpen} className="lg:hidden">
        <div className="fixed inset-0 z-10" />
        <DialogPanel className="fixed inset-y-0 right-0 z-10 w-full overflow-y-auto bg-white px-6 py-6 sm:max-w-sm sm:ring-1 sm:ring-gray-900/10">
          <div className="flex items-center gap-x-6">
            <Link href="#" className="-m-1.5 p-1.5">
              <span className="sr-only">{TITLE}</span>
              <Logo size="text-2xl" />
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="-m-2.5 rounded-md p-2.5 text-gray-700"
            >
              <span className="sr-only">Close menu</span>
              <XMarkIcon aria-hidden="true" className="h-6 w-6" />
            </button>
          </div>
          <div className="mt-6 flow-root">
            <div className="-my-6 divide-y divide-gray-500/10">
              <div className="space-y-2 py-6">
                {navigation.map(({ app, ...item }) => {
                  const Anchor = app ? Link : 'a';
                  return (
                    <Anchor
                      key={item.name}
                      href={item.href}
                      {...linkProps(item.external)}
                      className="-mx-3 flex items-center gap-x-1.5 rounded-lg px-3 py-2 text-base font-semibold leading-7 text-gray-900 hover:bg-gray-50"
                    >
                      {item.name}
                      {item.external && <ExternalIcon />}
                    </Anchor>
                  );
                })}
              </div>
            </div>
          </div>
        </DialogPanel>
      </Dialog>
    </header>
  );
}
