import {readWorld} from '../world-store.js'
import {versionHandler} from '../version.js'

export default versionHandler(readWorld)
