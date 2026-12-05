# El-Elyon Learning Centre Bill Portal

A browser-based school bill management portal built with HTML, CSS and vanilla JavaScript.

## Main features
- Register, edit, search and delete learner bill records.
- Import and export learner records using Excel.
- Configure school identity, logo, academic year, term, issue date, next-term date and payment notes.
- Configure Abacus fee and Abacus registration separately for each class. Classes can be exempt by setting either amount to GHC 0.00.
- Saving a class charge applies the configured amounts to existing learners in that class and new learners receive the class amounts automatically when the class is selected. The amounts can still be adjusted on an individual learner record afterward.
- Generate a separate print-ready PDF for one selected class at a time.
- Each A4 landscape page contains two learner bills side by side.
- Bill totals and amount-in-words are calculated automatically.

## Run the application
1. Extract the `el-elyon-bill-portal` folder.
2. Open the folder in VS Code.
3. Open `index.html` with the Live Server extension, or open it directly in a modern browser.
4. Go to **School Settings** and enter the correct school details, term dates, contact details, logo and payment information.
5. Go to **Learners & Bills** and configure the Abacus fee and registration amounts for each applicable class.
6. Add learners manually or download the Excel template and import your learner list.
7. Open **Print Bills**, select one specific class, then choose **Generate selected class PDF**.
8. In the browser print window, select **Save as PDF**, paper size **A4**, orientation **Landscape**, margins **Default** or **Minimum**, scale **100%**, and enable background graphics.
9. Repeat the process for each class. The PDF document title is set to the selected class to help identify the saved file.

## Excel columns
The template includes: Name of Learner, Class, Arrears, Tuition Fee, Feeding Fee, PTA Dues, Maintenance Fee, Examination Fees, Abacus Fee, Abacus Registration and Adjustment. The import adds new records to existing records and skips duplicate name/class combinations.

## Storage and important limitations
- This version stores records in the current browser's LocalStorage. Data does not automatically synchronize between computers or browsers.
- Export your learner records regularly as a backup. Clearing browser site data can erase the saved records.
- Excel import/export uses SheetJS from a CDN, so an internet connection is required for those features unless the library is downloaded and hosted locally.
- PDF output is produced through the browser's print dialog, not a server-side PDF engine. Each class is exported separately by selecting that class and saving its print output as a PDF.
- This is a front-end version, not a multi-user database system. For shared access, user accounts, audit trails and reliable central backups, connect it to a PHP/MySQL backend.
