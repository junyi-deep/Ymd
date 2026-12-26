import MindMap from 'simple-mind-map'
import AssociativeLine from 'simple-mind-map/src/plugins/AssociativeLine.js'
import Drag from 'simple-mind-map/src/plugins/Drag.js'
import Export from 'simple-mind-map/src/plugins/Export.js'
import KeyboardNavigation from 'simple-mind-map/src/plugins/KeyboardNavigation.js'
import NodeImgAdjust from 'simple-mind-map/src/plugins/NodeImgAdjust.js'
import OuterFrame from 'simple-mind-map/src/plugins/OuterFrame.js'
import RainbowLines from 'simple-mind-map/src/plugins/RainbowLines.js'
import SearchPlugin from 'simple-mind-map/src/plugins/Search.js'
import Select from 'simple-mind-map/src/plugins/Select.js'

class MapAssociativeLine extends AssociativeLine {
  protected checkOverlapNode(x: number, y: number) {
    // The library queues overlap checks that can run after the line is completed or canceled.
    if (this.isCreatingLine && this.creatingStartNode) super.checkOverlapNode(x, y)
  }

  cancelCreateLine() {
    if (this.isCreatingLine) super.cancelCreateLine()
  }
}

for (const plugin of [MapAssociativeLine, Drag, Export, KeyboardNavigation, NodeImgAdjust, OuterFrame, RainbowLines, SearchPlugin, Select]) MindMap.usePlugin(plugin)
MindMap.extendNodeDataNoStylePropList(['ymdMarker', 'ymdFloating', 'ymdTask', 'ymdTodo', 'ymdStructure', 'ymdAudio', 'ymdOriginalImageSize', 'ymdCallouts', 'ymdNumbering', 'ymdPitch', 'ymdEquation'])

// addPlugin registers the plugin for future instances (including detached
// branch exports) and initializes it on the already mounted canvas.
export async function enablePdfExport(map: MindMap) {
  const { default: ExportPDF } = await import('simple-mind-map/src/plugins/ExportPDF.js')
  map.addPlugin(ExportPDF)
}

export default MindMap
