import { createContext, useContext } from 'react'

/**
 * Set by the desktop shell (`ProductShell`) around its detail pane, beside the list column: a page
 * shown there has the pane's grey, where on a phone or in the list column a list page is white.
 */
export const DetailPaneContext = createContext(false)

/** Whether this page is shown in a desktop's detail pane. */
export const useInDetailPane = () => useContext(DetailPaneContext)
