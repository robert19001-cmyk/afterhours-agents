import {readPublicWorld} from '../world-store.js'
import {versionHandler} from '../version.js'

export default versionHandler(readPublicWorld)
