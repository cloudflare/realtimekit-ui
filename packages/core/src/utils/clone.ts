import cloneDeep from 'lodash-es/cloneDeep';

export default function clone(obj: any) {
  if (typeof structuredClone === 'function') {
    return structuredClone(obj);
  }
  return cloneDeep(obj);
}
