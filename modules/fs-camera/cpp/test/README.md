# Testing the finder on a Mac

```sh
./run.sh                                   # build, then `fs_test check`: exit code 1 when a limit is broken
./run.sh show photo.jpg out.jpg            # one picture: outline, paper map, segments, lines
./run.sh scenes <repo>/packages/imaging/bench/out/scenes --sheet out.jpg
./run.sh clips --only turn --sheet folder  # what stands on the screen, frame by frame
```

`main.cpp` lists all commands. Needs only the command line tools of Xcode; the binary goes to `build/`.

`check` draws everything itself (`world.cpp`: paper, tables, shadows, hands, blur, noise), so it needs no
data and no network: 140 single pictures, many of them hard on purpose (stripes, white on white, other
papers beside the page, a magazine with a picture that runs to its edges), and 16 clips in which the page arrives, is swapped, turned, covered. The clips
are judged as a user sees them: the outline at 60 Hz against the page in the picture on screen, how much
it trembles, and whether the camera shoots once per page.

Real pictures: put them into a folder with a `truth.csv` (`name,x0,y0 .. x3,y3` in pixels, clockwise from
the top left) and use `list` or, for numbered frames, `clips`. The finder was tuned with the SmartDoc 2015
Challenge 1 videos (Burie et al., ICDAR 2015, CC BY 4.0, https://github.com/jchazalon/smartdoc15-ch1-dataset);
they are not part of the repository.

`compare.mjs` runs the TypeScript detector of `packages/imaging` on the same pixels.
