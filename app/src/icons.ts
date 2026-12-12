import { type Component, defineComponent, h, type PropType } from 'vue';
import { CachedIcon } from 'vue-cached-icon';
import type { IconOptions, IconSet } from 'vuetify';
import { aliases } from 'vuetify/iconsets/mdi';

/**
 * A Vuetify icon as `<cached-icon>`: the SVG of the Material Design icon named `icon` (`mdi-…`), filling the
 * `.v-icon` box. The root carries the icon's name as a class, as with Vuetify's class icons.
 */
export const CachedIconSetIcon = defineComponent({
  name: 'CachedIconSetIcon',
  props: {
    icon: { type: String, default: undefined },
    tag: { type: [String, Object, Function] as PropType<string | Component>, required: true },
  },
  setup(props) {
    return () =>
      h(props.tag, { class: props.icon }, [
        // The icon is the size of the `.v-icon` font, with no reach below the baseline.
        h(CachedIcon, { name: props.icon, style: { '--cached-icon-size': '1em', '--cached-icon-descent': '0px' } }),
      ]);
  },
});

/** Vuetify's icons: the aliases of its `mdi` set (`$close`, `$expand` …), every icon shown by vue-cached-icon. */
export const ICONS: IconOptions = {
  defaultSet: 'mdi',
  aliases,
  sets: { mdi: { component: CachedIconSetIcon } as unknown as IconSet },
};
