import { useEffect } from 'react';

const brand = 'Aspireedge Learning';
const homeTitle = 'Aspireedge Learning | Online Courses';

export function usePageTitle(title?: string) {
  useEffect(() => {
    if (title) document.title = title === homeTitle ? title : title + ' | ' + brand;
  }, [title]);
}
