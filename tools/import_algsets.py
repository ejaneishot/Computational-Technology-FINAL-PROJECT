# Builds the data/*.txt algorithm files from the @moishy/algsets npm package.
# Written with AI help (Claude). See "Using AI tools" in README.md.
#
#   npm install --ignore-scripts @moishy/algsets
#   python tools/import_algsets.py node_modules/@moishy/algsets/script/src data
#
# The package's files are read as plain text; none of its code is run.
# pathlib: file paths that work the same on Windows, Mac and Linux
import pathlib
# re: regular expressions, used to find the cases inside the package's .js files
import re
# sys: lets us read the two folder paths typed on the command line
import sys

# Which algorithm sets we import.
# key = the folder name inside the npm package,
# value = (the class we write in our file, the name of our output file).
# COLL is stored in a folder called "coll-epll" in the package, so we rename it here.
SETS = {"pll": ("PLL", "pll.txt"), "oll": ("OLL", "oll.txt"),
        "coll-epll": ("COLL", "coll.txt"), "zbll": ("ZBLL", "zbll.txt")}

# Finds one case block in the package's index.js, for example:
# { id: "...", name: "T", ..., algs: [ ... ],
# group(1) = id, group(2) = case name, group(3) = other fields we skip, group(4) = the text of the algs list.
# re.S lets "." match new lines too, because one case block spans many lines.
CASE = re.compile(r'\{\s*id:\s*"([^"]+)",\s*name:\s*"([^"]+)",(.*?)algs:\s*\[(.*?)\n\s*\],', re.S)


# Reads one index.js file and returns a list of (case name, [algorithms]).
def read_cases(path):
    # read the whole file as plain text (we never run the package's JavaScript, which is safer)
    text = path.read_text()
    # skip everything before "cases:" so we only search inside the list of cases
    body = text[text.index("cases:"):]
    # the result: one (name, algorithms) pair per case
    cases = []
    # go through every case block the regex finds
    for m in CASE.finditer(body):
        # the text between "algs: [" and the closing "]"
        block = m.group(4)
        # Some sets store { alg: "...", source: "..." }, others store plain strings.
        algs = re.findall(r'alg:\s*"([^"]*)"', block) or re.findall(r'"([^"]*)"', block)
        # keep the case name together with all of its algorithms
        cases.append((m.group(2), algs))
    return cases


# Builds every data/*.txt file.
# src = the package's script/src folder, out = our data folder.
def main(src, out):
    # turn the two text paths into Path objects so we can join them with "/"
    src, out = pathlib.Path(src), pathlib.Path(out)
    # make the output folder if it does not exist yet
    out.mkdir(exist_ok=True)
    # one pass for each algorithm set (PLL, OLL, COLL, ZBLL)
    for key, (cls, fname) in SETS.items():
        # each set keeps its cases in <set folder>/index.js
        cases = read_cases(src / key / "index.js")
        # total number of algorithms in this set (one case can have several algorithms)
        n = sum(len(algs) for _, algs in cases)
        # header lines at the top of the file: what it holds, where it came from,
        # the line format, and how to check it. They start with // so Kubus skips them.
        lines = [f"// {cls} algorithms: {n} algorithms for {len(cases)} cases.",
                 "// Source: SpeedCubeDB (https://speedcubedb.com), as collected in the npm package",
                 "// @moishy/algsets v0.3.5 (MIT licence). Imported with tools/import_algsets.py.",
                 "// Format: name | class | algorithm. The name is the case, then # and the variant number.",
                 "// Check them with: node tools/evaluate.js, or paste into the Check algorithms tab.", ""]
        # one line per algorithm, e.g. "T #1 | PLL | R U R' ...".
        # The "#1", "#2" number tells apart different algorithms for the same case.
        for name, algs in cases:
            lines += [f"{name} #{i} | {cls} | {a}" for i, a in enumerate(algs, 1)]
        # write the file, with a new line at the very end
        (out / fname).write_text("\n".join(lines) + "\n")
        # print a short summary so we can see the import worked
        print(f"{fname}: {n} algorithms, {len(cases)} cases")


# only run main() when this file is started directly, not when it is imported
if __name__ == "__main__":
    # argv[1] = package folder, argv[2] = output folder
    main(sys.argv[1], sys.argv[2])
