import ScrollScene from "../ScrollScene";
import HeroGrid from "./index";

export default function HeroGridScene({ track, ...props }) {
  return (
    <ScrollScene track={track}>
      {(sceneProps) => <HeroGrid {...sceneProps} {...props} />}
    </ScrollScene>
  );
}
