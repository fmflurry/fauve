import { untracked } from '@angular/core';

export function Untracked() {
  return function (
    _target: object,
    _key: string,
    descriptor: PropertyDescriptor,
  ): PropertyDescriptor {
    const method = descriptor.value as (...args: unknown[]) => unknown;
    descriptor.value = function (this: unknown, ...args: unknown[]): unknown {
      return untracked(() => method.apply(this, args));
    };
    return descriptor;
  };
}
